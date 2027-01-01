import { useSampleRecords, SampleMark } from "@/components/common/useSampleRecords";
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem } from "@/components/ui/command";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Layers, Plus, Trash2, Save, Building2, AlertCircle,
  Search, Download, History, CalendarDays, ChevronRight, ChevronDown, PlusCircle, Percent, Tag,
  CheckCircle2, Check, ChevronsUpDown, Copy, Bell, Mail, Landmark, CreditCard, LayoutGrid, List, Info
} from "lucide-react";
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible";
import { toast } from "sonner";
import { createPageUrl } from "@/utils";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { base44 } from "@/api/base44Client";
import { COUNTRIES } from "@/data/countries";
import {
  getTierEffectivePeriod,
  getTierLifecycle,
  getTierScopeLabel,
  filterTierStructures,
  groupTierStructures,
  isHistoricalTierSelection,
  isTierSelectionReadOnly,
  shouldBootstrapTierSelection,
  isAnnualTierStructure,
  TIER_LIFECYCLE,
} from "@/lib/membershipTierNavigation";
import { parseFlatMembershipCost } from "../../../shared/membershipFlatCost.js";
import { billingPeriodMonths } from "../../../shared/rollingMembershipTerm.js";
import { directDebitPolicyText } from "@/lib/directDebitConsentSummary";
import { termEndFieldsFromConfig, memberDateTermPolicyErrors } from "@/lib/memberDateTermPolicy";

const MONTHS = [
  { value: 1, label: 'January' }, { value: 2, label: 'February' }, { value: 3, label: 'March' },
  { value: 4, label: 'April' }, { value: 5, label: 'May' }, { value: 6, label: 'June' },
  { value: 7, label: 'July' }, { value: 8, label: 'August' }, { value: 9, label: 'September' },
  { value: 10, label: 'October' }, { value: 11, label: 'November' }, { value: 12, label: 'December' },
];

const FREE_PERIOD_UNITS = [
  { value: 'days', label: 'Days' },
  { value: 'weeks', label: 'Weeks' },
  { value: 'months', label: 'Months' },
];

function getDaysInMonth(month) {
  return new Date(2024, month, 0).getDate();
}

const CURRENCIES = [
  { value: 'GBP', label: 'GBP (\u00a3)', symbol: '\u00a3' },
  { value: 'USD', label: 'USD ($)', symbol: '$' },
  { value: 'EUR', label: 'EUR (\u20ac)', symbol: '\u20ac' },
  { value: 'AUD', label: 'AUD (A$)', symbol: 'A$' },
  { value: 'NZD', label: 'NZD (NZ$)', symbol: 'NZ$' },
];

const BILLING_PERIODS = [
  { value: 'annual', label: 'Annual' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
];

function getCurrencySymbol(code) {
  return CURRENCIES.find(c => c.value === code)?.symbol || code;
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function deriveInvoiceRecipients(c) {
  if (c && c.invoice_recipients && typeof c.invoice_recipients === 'object') {
    const r = c.invoice_recipients;
    return {
      invoicing_email: !!r.invoicing_email,
      primary_contact: !!r.primary_contact,
      role_ids: Array.isArray(r.role_ids) ? [...r.role_ids] : [],
    };
  }
  const legacyField = c?.invoice_email_field_name;
  const legacyRoles = Array.isArray(c?.invoice_recipient_role_ids) ? c.invoice_recipient_role_ids : [];
  return {
    invoicing_email: true,
    primary_contact: legacyField !== 'invoicing_email',
    role_ids: legacyRoles,
  };
}

function getTodayStr() {
  return new Date().toISOString().split('T')[0];
}

const WIZARD_STEPS = [
  { number: 1, label: 'Scope', subtitle: 'Define the structure name and scope' },
  { number: 2, label: 'Tier Model', subtitle: 'Choose tiered or flat pricing' },
  { number: 3, label: 'Period', subtitle: 'Set membership year settings' },
  { number: 4, label: 'Discounts', subtitle: 'Configure discounts and free periods' },
  { number: 5, label: 'Pricing', subtitle: 'Set currency and pricing details' },
  { number: 6, label: 'Payment', subtitle: 'Configure payment settings' },
  { number: 7, label: 'Reminders', subtitle: 'Configure renewal email reminders' },
  { number: 8, label: 'Summary', subtitle: 'Review and save your configuration' },
];

const REMINDER_OFFSET_UNITS = [
  { value: 'days', label: 'Days' },
  { value: 'weeks', label: 'Weeks' },
];

const REMINDER_DIRECTIONS = [
  { value: 'before', label: 'Before renewal' },
  { value: 'after', label: 'After renewal' },
];

function StepIndicator({ currentStep, onStepClick }) {
  return (
    <div className="flex items-center justify-between w-full mb-8">
      {WIZARD_STEPS.map((step, idx) => {
        const isCompleted = currentStep > step.number;
        const isActive = currentStep === step.number;
        const isFuture = currentStep < step.number;
        return (
          <div key={step.number} className="flex items-center flex-1 last:flex-none">
            <button
              type="button"
              onClick={() => onStepClick(step.number)}
              className="flex flex-col items-center gap-1 cursor-pointer group"
              data-testid={`wizard-step-${step.number}`}
            >
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium transition-colors
                  ${isActive ? 'bg-primary text-primary-foreground' : ''}
                  ${isCompleted ? 'bg-primary/10 text-primary' : ''}
                  ${isFuture ? 'bg-muted text-muted-foreground' : ''}
                `}
              >
                {isCompleted ? <CheckCircle2 className="w-5 h-5" /> : step.number}
              </div>
              <span className={`text-xs hidden sm:block ${isActive ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>
                {step.label}
              </span>
            </button>
            {idx < WIZARD_STEPS.length - 1 && (
              <div className={`flex-1 h-px mx-2 ${currentStep > step.number ? 'bg-primary/40' : 'bg-border'}`} />
            )}
          </div>
        );
      })}
    </div>
  );
}

function getCountryOptionsForField(field) {
  if (!field || (field.field_type !== 'country' && field.field_type !== 'countries')) return null;
  if (field.all_countries !== false) return COUNTRIES;
  let selected = field.selected_countries || [];
  if (typeof selected === 'string') {
    try { selected = JSON.parse(selected); } catch { selected = []; }
  }
  if (!Array.isArray(selected) || selected.length === 0) return COUNTRIES;
  return COUNTRIES.filter(c => selected.includes(c.code));
}

function parseMatchValueArray(matchValue) {
  if (!matchValue) return [];
  try {
    const parsed = JSON.parse(matchValue);
    if (Array.isArray(parsed)) return parsed;
  } catch {}
  return matchValue ? [matchValue] : [];
}

function CountryMultiSelect({ value, onChange, countries, disabled, testId }) {
  const [open, setOpen] = useState(false);
  const selected = useMemo(() => parseMatchValueArray(value), [value]);
  const selectedLabels = useMemo(() => {
    if (selected.length === 0) return '';
    return selected.map(code => {
      const c = COUNTRIES.find(ct => ct.code === code);
      return c ? c.name : code;
    }).join(', ');
  }, [selected]);

  const allSelected = selected.length === countries.length && countries.length > 0;

  const toggleCountry = useCallback((code) => {
    const next = selected.includes(code)
      ? selected.filter(c => c !== code)
      : [...selected, code];
    onChange(next.length > 0 ? JSON.stringify(next) : '');
  }, [selected, onChange]);

  const selectAll = useCallback(() => {
    onChange(JSON.stringify(countries.map(c => c.code)));
  }, [countries, onChange]);

  const deselectAll = useCallback(() => {
    onChange('');
  }, [onChange]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="justify-between font-normal w-full min-h-9"
          data-testid={testId}
        >
          <span className="truncate text-left flex-1">
            {selected.length > 0
              ? `${selected.length} ${selected.length === 1 ? 'country' : 'countries'} selected`
              : 'Select countries...'}
          </span>
          <ChevronsUpDown className="ml-1 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[280px] p-0" align="start">
        <div className="flex items-center justify-between gap-2 flex-wrap border-b px-3 py-2">
          <span className="text-xs text-muted-foreground">
            {selected.length} / {countries.length} selected
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={allSelected ? deselectAll : selectAll}
            data-testid={`${testId}-toggle-all`}
          >
            {allSelected ? 'Deselect All' : 'Select All'}
          </Button>
        </div>
        <Command>
          <CommandInput placeholder="Search countries..." />
          <CommandList>
            <CommandEmpty>No country found.</CommandEmpty>
            <CommandGroup className="max-h-[200px] overflow-auto">
              {countries.map(c => (
                <CommandItem
                  key={c.code}
                  value={c.name}
                  onSelect={() => toggleCountry(c.code)}
                >
                  <Check className={`mr-2 h-4 w-4 ${selected.includes(c.code) ? 'opacity-100' : 'opacity-0'}`} />
                  {c.name}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
        {selected.length > 0 && (
          <div className="border-t p-2">
            <p className="text-xs text-muted-foreground">{selectedLabels}</p>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

function ScheduleSettingHelp({ label, children, testId }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-6 w-6 text-muted-foreground"
          aria-label={`About ${label}`}
          data-testid={testId}
        >
          <Info className="h-4 w-4" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 text-sm" align="start">
        <p className="font-medium mb-1">{label}</p>
        <div className="space-y-2 text-muted-foreground">{children}</div>
      </PopoverContent>
    </Popover>
  );
}

export default function MembershipTierManagement() {
  const { sampleLabel } = useSampleRecords();
  const { isFeatureExcluded, isAccessReady } = useMemberAccess();
  const [accessChecked, setAccessChecked] = useState(false);
  const queryClient = useQueryClient();

  const [config, setConfig] = useState({
    id: null,
    name: 'Default',
    field_source: '',
    field_id: null,
    field_name: null,
    currency: 'GBP',
    billing_period: 'annual',
    is_active: true,
    effective_from: getTodayStr(),
    membership_start_month: 1,
    membership_start_day: 1,
    prorata_enabled: false,
    free_period_enabled: false,
    free_period_amount: null,
    free_period_unit: null,
    rollover_enabled: false,
    structure_field_id: null,
    structure_match_value: null,
    structure_scope_type: 'organization',
    pricing_model: 'tiered',
    start_mode: 'fixed_date',
    flat_cost: null,
    flat_vat_rate: null,
    nominal_code: null,
    xero_project_code: null,
    auto_approve_fees: false,
    online_card_payment: false,
    dd_enabled: false,
    dd_policy_version: null,
    dd_collection_end_policy: null,
    dd_pricing_policy: null,
    dd_instalment_count: 12,
    dd_monthly_amount: null,
    dd_first_collection_rule: 'earliest',
    dd_collection_day: 1,
    dd_activation_rule: 'first_payment',
    dd_auto_renew: true,
    dd_grace_days: 7,
    dd_arrears_policy: 'manual_review',
    dd_arrears_fallback_role_id: null,
    monthly_post_grace_collection_policy: 'stop_collecting',
    dd_terms_version: 'v1',
    dd_migration_enabled: false,
    card_monthly_enabled: false,
    dd_invoicing_mode: 'annual',
    renewal_open_days: 0,
    renewal_grace_days: 0,
    ...termEndFieldsFromConfig(null),
    renewal_disable_login: false,
    renewal_change_role: false,
    renewal_fallback_role_id: null,
  });

  const [selectedActiveConfigId, setSelectedActiveConfigId] = useState(null);
  const [bands, setBands] = useState([]);
  const [discounts, setDiscounts] = useState([]);
  const [vatOverrides, setVatOverrides] = useState([]);
  const [reminders, setReminders] = useState([]);
  const [hasChanges, setHasChanges] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [previewSearch, setPreviewSearch] = useState('');
  const [viewingHistorical, setViewingHistorical] = useState(null);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [pageMode, setPageMode] = useState('list');
  const [structureSearch, setStructureSearch] = useState('');
  const [structureViewMode, setStructureViewMode] = useState('card');
  const [wizardStep, setWizardStep] = useState(8);
  const [fieldErrors, setFieldErrors] = useState({});
  const [ddTotalConfirmed, setDdTotalConfirmed] = useState(false);
  const activeConfigRequestRef = useRef(0);

  useEffect(() => {
    if (isAccessReady) {
      if (isFeatureExcluded('page_MembershipTierManagement')) {
        window.location.href = createPageUrl('Events');
      } else {
        setAccessChecked(true);
      }
    }
  }, [isFeatureExcluded, isAccessReady]);

  const { data: tierData, isLoading: loadingConfig } = useQuery({
    queryKey: ['membership-tiers'],
    queryFn: async () => {
      const response = await fetch('/api/membership/tiers', { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch tier configuration');
      return response.json();
    },
    staleTime: 0,
    refetchOnMount: true,
  });

  const { data: availableFields = [], isLoading: loadingFields } = useQuery({
    queryKey: ['membership-tier-fields'],
    queryFn: async () => {
      const response = await fetch('/api/membership/tiers?action=fields', { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch available fields');
      return response.json();
    },
  });

  const { data: discountFields = [] } = useQuery({
    queryKey: ['membership-discount-fields', config.structure_scope_type],
    queryFn: async () => {
      const scopeType = config.structure_scope_type || 'organization';
      const response = await fetch(`/api/membership/tiers?action=discount_fields&scope_type=${scopeType}`, { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch discount fields');
      return response.json();
    },
  });

  const {
    data: termEndFields = [],
    isPending: loadingTermEndFields,
    isError: termEndFieldsFailed,
    refetch: refetchTermEndFields,
    isFetching: fetchingTermEndFields,
  } = useQuery({
    queryKey: ['membership-term-end-fields'],
    queryFn: async () => {
      const response = await fetch('/api/membership/tiers?action=term_end_fields', { credentials: 'include' });
      if (!response.ok) throw new Error('Could not load member date fields');
      const result = await response.json();
      if (!Array.isArray(result.fields)) throw new Error('Invalid member date fields response');
      return result.fields.filter(field => field.field_type === 'date');
    },
    enabled: config.structure_scope_type === 'member' || config.term_end_mode === 'member_date_field',
    retry: false,
  });

  const { data: structureFields = [] } = useQuery({
    queryKey: ['membership-structure-fields', config.structure_scope_type],
    queryFn: async () => {
      const scopeType = config.structure_scope_type || 'organization';
      const response = await fetch(`/api/membership/tiers?action=structure_fields&scope_type=${scopeType}`, { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch structure fields');
      return response.json();
    },
  });

  const { data: invoiceRecipientRoles = [] } = useQuery({
    queryKey: ['membership-invoice-recipient-roles'],
    queryFn: async () => {
      const response = await fetch('/api/membership/roles', { credentials: 'include' });
      if (!response.ok) return [];
      const result = await response.json();
      return result.data || [];
    },
  });

  const { data: emailTemplates = [] } = useQuery({
    queryKey: ['/api/entities/EmailTemplate'],
    queryFn: async () => {
      try {
        const list = await base44.entities.EmailTemplate.list();
        return Array.isArray(list) ? list.filter(t => t.is_active !== false) : [];
      } catch {
        return [];
      }
    },
  });

  const { data: invoiceAddressFields = [] } = useQuery({
    queryKey: ['membership-invoice-address-fields', config.structure_scope_type],
    queryFn: async () => {
      const scopeType = config.structure_scope_type || 'organization';
      const response = await fetch(`/api/membership/tiers?action=invoice_address_fields&scope_type=${scopeType}`, { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch invoice address fields');
      return response.json();
    },
  });

  const { data: historicalData, isLoading: loadingHistorical } = useQuery({
    queryKey: ['membership-tier-historical', viewingHistorical],
    queryFn: async () => {
      const response = await fetch(`/api/membership/tiers?configId=${viewingHistorical}`, { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch historical config');
      return response.json();
    },
    enabled: !!viewingHistorical,
  });

  const { data: systemSettings = [] } = useQuery({
    queryKey: ['/api/entities/SystemSettings'],
    queryFn: () => base44.entities.SystemSettings.list()
  });

  const availableVatRates = useMemo(() => {
    const setting = systemSettings.find(s => s.setting_key === 'xero_vat_rates');
    if (setting?.setting_value) {
      try {
        const parsed = JSON.parse(setting.setting_value);
        return parsed.rates || [];
      } catch (e) {
        return [];
      }
    }
    return [];
  }, [systemSettings]);

  const globalNominalCode = useMemo(() => {
    const setting = systemSettings.find(s => s.setting_key === 'membership_nominal_ledger');
    return (setting?.setting_value || '').trim();
  }, [systemSettings]);

  const { data: previewData, isLoading: loadingPreview, refetch: refetchPreview } = useQuery({
    queryKey: ['membership-tier-preview', viewingHistorical || selectedActiveConfigId],
    queryFn: async () => {
      const previewConfigId = viewingHistorical || selectedActiveConfigId;
      const url = previewConfigId
        ? `/api/membership/tiers?action=preview&configId=${previewConfigId}`
        : '/api/membership/tiers?action=preview';
      const response = await fetch(url, { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch preview');
      return response.json();
    },
    enabled: showPreview,
    staleTime: 0,
  });

  useEffect(() => {
    if (viewingHistorical && historicalData?.config?.id === viewingHistorical) {
      const c = historicalData.config;
      setConfig({
        id: c.id,
        name: c.name || 'Default',
        field_source: c.field_source || '',
        field_id: c.field_id || null,
        field_name: c.field_name || null,
        currency: c.currency || 'GBP',
        billing_period: c.billing_period || 'annual',
        is_active: c.is_active !== false,
        effective_from: c.effective_from || '',
        membership_start_month: c.membership_start_month ?? 1,
        membership_start_day: c.membership_start_day ?? 1,
        prorata_enabled: c.prorata_enabled ?? false,
        free_period_enabled: !!(c.free_period_amount),
        free_period_amount: c.free_period_amount ?? null,
        free_period_unit: c.free_period_unit ?? null,
        rollover_enabled: c.rollover_enabled ?? false,
        structure_field_id: c.structure_field_id || null,
        structure_match_value: c.structure_match_value || null,
        structure_scope_type: c.structure_scope_type || 'organization',
        pricing_model: c.pricing_model || 'tiered',
        start_mode: c.start_mode || 'fixed_date',
        flat_cost: c.flat_cost ?? null,
        flat_vat_rate: c.flat_vat_rate || null,
        nominal_code: c.nominal_code || null,
        xero_project_code: c.xero_project_code || null,
        invoice_description: c.invoice_description || null,
        auto_approve_fees: c.auto_approve_fees ?? false,
        online_card_payment: c.online_card_payment ?? false,
        ...renewalFieldsFromConfig(c),
        ...ddFieldsFromConfig(c),
        invoice_address_field: c.invoice_address_field_id || (c.invoice_address_field_name ? `core:${c.invoice_address_field_name}` : null),
        invoice_recipients: deriveInvoiceRecipients(c),
        fee_link_email_template_id: c.fee_link_email_template_id || null,
      });
      setBands((historicalData.bands || []).map(b => ({
        ...b,
        min_value: b.min_value?.toString() || '0',
        max_value: b.max_value?.toString() || '',
        annual_cost: b.annual_cost?.toString() || '0',
        dd_monthly_amount: b.dd_monthly_amount != null ? b.dd_monthly_amount.toString() : '',
      })));
      setDiscounts((historicalData.discounts || []).map(d => ({
        ...d,
        discount_value: d.discount_value?.toString() || '0',
      })));
      setVatOverrides(historicalData.vatOverrides || []);
      setReminders((historicalData.reminders || []).map(r => ({
        ...r,
        offset_value: r.offset_value?.toString() ?? '0',
      })));
      setHasChanges(false);
      setIsCreatingNew(false);
      setWizardStep(8);
    }
  }, [viewingHistorical, historicalData]);

  const loadConfigIntoState = (c, configBands, configDiscounts, configVatOverrides, configReminders) => {
    const inferredPricingModel = c.pricing_model || 'tiered';
    const inferredStartMode = c.start_mode || 'fixed_date';
    const inferredFlatCost = c.flat_cost ?? null;

    setConfig({
      id: c.id,
      name: c.name || 'Default',
      field_source: c.field_source || '',
      field_id: c.field_id || null,
      field_name: c.field_name || null,
      currency: c.currency || 'GBP',
      billing_period: c.billing_period || 'annual',
      is_active: c.is_active !== false,
      effective_from: c.effective_from || '',
      membership_start_month: c.membership_start_month ?? 1,
      membership_start_day: c.membership_start_day ?? 1,
      prorata_enabled: c.prorata_enabled ?? false,
      free_period_enabled: !!(c.free_period_amount),
      free_period_amount: c.free_period_amount ?? null,
      free_period_unit: c.free_period_unit ?? null,
      rollover_enabled: c.rollover_enabled ?? false,
      structure_field_id: c.structure_field_id || null,
      structure_match_value: c.structure_match_value || null,
      structure_scope_type: c.structure_scope_type || 'organization',
      pricing_model: inferredPricingModel,
      start_mode: inferredStartMode,
      flat_cost: inferredFlatCost,
      flat_vat_rate: c.flat_vat_rate || null,
      nominal_code: c.nominal_code || null,
      xero_project_code: c.xero_project_code || null,
      invoice_description: c.invoice_description || null,
      auto_approve_fees: c.auto_approve_fees ?? false,
      online_card_payment: c.online_card_payment ?? false,
      ...renewalFieldsFromConfig(c),
      ...ddFieldsFromConfig(c),
      invoice_address_field: c.invoice_address_field_id || (c.invoice_address_field_name ? `core:${c.invoice_address_field_name}` : null),
      invoice_recipients: deriveInvoiceRecipients(c),
      fee_link_email_template_id: c.fee_link_email_template_id || null,
    });
    if (configBands?.length > 0) {
      setBands(configBands.map(b => ({
        ...b,
        min_value: b.min_value != null ? b.min_value.toString() : '',
        max_value: b.max_value != null ? b.max_value.toString() : '',
        annual_cost: b.annual_cost?.toString() || '0',
        match_value: b.match_value ?? '',
        dd_monthly_amount: b.dd_monthly_amount != null ? b.dd_monthly_amount.toString() : '',
      })));
    } else {
      setBands([]);
    }
    setDiscounts((configDiscounts || []).map(d => ({
      ...d,
      discount_value: d.discount_value?.toString() || '0',
    })));
    setVatOverrides(configVatOverrides || []);
    setReminders((configReminders || []).map(r => ({
      ...r,
      offset_value: r.offset_value?.toString() ?? '0',
    })));
    setHasChanges(false);
  };

  useEffect(() => {
    if (tierData && shouldBootstrapTierSelection({
      selectedId: selectedActiveConfigId,
      viewingHistorical,
      isCreatingNew,
    })) {
      if (tierData.config) {
        loadConfigIntoState(tierData.config, tierData.bands, tierData.discounts, tierData.vatOverrides, tierData.reminders);
        setSelectedActiveConfigId(tierData.config.id);
        setWizardStep(8);
      } else {
        setBands([]);
        setDiscounts([]);
        setVatOverrides([]);
        setReminders([]);
        setHasChanges(false);
      }
    }
  }, [tierData, selectedActiveConfigId, viewingHistorical, isCreatingNew]);

  const saveMutation = useMutation({
    mutationFn: async (payload) => {
      const response = await fetch('/api/membership/tiers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const err = await response.json();
        const e = new Error(err.error || 'Failed to save');
        e.field = err.field || null;
        throw e;
      }
      return response.json();
    },
    onSuccess: (data) => {
      if (data.config) {
        setConfig(prev => ({ ...prev, id: data.config.id }));
        setSelectedActiveConfigId(data.config.id);
      }
      queryClient.invalidateQueries({ queryKey: ['membership-tiers'] });
      queryClient.invalidateQueries({ queryKey: ['membership-tier-preview'] });
      setHasChanges(false);
      setIsCreatingNew(false);
      setViewingHistorical(null);
      setFieldErrors({});
      toast.success(isCreatingNew ? 'New tier structure created successfully' : 'Membership tier structure saved successfully');
    },
    onError: (error) => {
      if (error.field) {
        setFieldErrors((prev) => ({ ...prev, [error.field]: error.message }));
        if (error.field === 'fee_link_email_template_id') {
          setWizardStep(5);
        }
        if (['term_end_mode', 'term_end_field_id'].includes(error.field)) {
          setWizardStep(3);
        }
      }
      toast.error(error.message || 'Failed to save tier structure');
    },
  });

  const handleFieldChange = (fieldKey) => {
    if (fieldKey.startsWith('core:')) {
      const coreName = fieldKey.replace('core:', '');
      setConfig(prev => ({
        ...prev,
        field_source: 'core',
        field_id: null,
        field_name: coreName,
      }));
    } else {
      const field = availableFields.find(f => f.id === fieldKey);
      setConfig(prev => ({
        ...prev,
        field_source: 'custom',
        field_id: fieldKey,
        field_name: field?.label || field?.name || null,
      }));
    }
    setHasChanges(true);
  };

  const handleConfigChange = (key, value) => {
    setConfig(prev => ({
      ...prev,
      [key]: value,
      ...(['dd_collection_end_policy', 'dd_pricing_policy'].includes(key) ? { dd_policy_version: 1 } : {}),
    }));
    setHasChanges(true);
  };

  const addBand = () => {
    if (isTextBasisField) {
      setBands(prev => [...prev, {
        id: `new-${Date.now()}`,
        label: `Tier ${prev.length + 1}`,
        min_value: '',
        max_value: '',
        match_value: '',
        annual_cost: '0',
      }]);
      setHasChanges(true);
      return;
    }
    const lastBand = bands[bands.length - 1];
    const nextMin = lastBand ? (parseFloat(lastBand.max_value) + 1 || parseFloat(lastBand.min_value) + 100) : 0;
    setBands(prev => [...prev, {
      id: `new-${Date.now()}`,
      label: `Tier ${prev.length + 1}`,
      min_value: nextMin.toString(),
      max_value: '',
      match_value: '',
      annual_cost: '0',
    }]);
    setHasChanges(true);
  };

  const updateBand = (index, key, value) => {
    setBands(prev => prev.map((b, i) => i === index ? { ...b, [key]: value } : b));
    setHasChanges(true);
  };

  const removeBand = (index) => {
    setBands(prev => prev.filter((_, i) => i !== index));
    setHasChanges(true);
  };

  const addDiscount = () => {
    setDiscounts(prev => [...prev, {
      id: `new-${Date.now()}`,
      field_id: '',
      field_label: '',
      match_condition: 'equals',
      match_value: '',
      discount_type: 'percentage',
      discount_value: '0',
      label: '',
    }]);
    setHasChanges(true);
  };

  const updateDiscount = (index, key, value) => {
    setDiscounts(prev => prev.map((d, i) => i === index ? { ...d, [key]: value } : d));
    setHasChanges(true);
  };

  const removeDiscount = (index) => {
    setDiscounts(prev => prev.filter((_, i) => i !== index));
    setHasChanges(true);
  };

  const addVatOverride = () => {
    setVatOverrides(prev => [...prev, {
      id: `new-${Date.now()}`,
      field_id: '',
      field_label: '',
      match_condition: 'equals',
      match_value: '',
      vat_rate: null,
      nominal_code: null,
      xero_project_code: null,
      label: '',
    }]);
    setHasChanges(true);
  };

  const updateVatOverride = (index, key, value) => {
    setVatOverrides(prev => prev.map((d, i) => i === index ? { ...d, [key]: value } : d));
    setHasChanges(true);
  };

  const removeVatOverride = (index) => {
    setVatOverrides(prev => prev.filter((_, i) => i !== index));
    setHasChanges(true);
  };

  const validateStep = (step) => {
    switch (step) {
      case 1:
        if (!config.name?.trim()) { toast.error('Please enter a structure name'); return false; }
        if (!config.effective_from) { toast.error('Please set an effective from date'); return false; }
        if (config.structure_field_id && !config.structure_match_value?.trim()) {
          toast.error('Please enter a match value for the structure scope, or remove the scope');
          return false;
        }
        return true;
      case 2:
        if (config.pricing_model === 'tiered' && !config.field_source) {
          toast.error('Please select a field to base tiers on');
          return false;
        }
        return true;
      case 3:
        return true;
      case 4:
        return true;
      case 5:
        if (config.pricing_model === 'tiered') {
          if (bands.length === 0) { toast.error('Please add at least one tier band'); return false; }
          if (isTextBasisField) {
            const seen = new Set();
            for (let i = 0; i < bands.length; i++) {
              const band = bands[i];
              if (!band.label?.trim()) { toast.error(`Tier ${i + 1} needs a label`); return false; }
              const raw = (band.match_value ?? '').toString().trim();
              if (!raw) { toast.error(`Tier "${band.label}" needs a match value`); return false; }
              const norm = raw.toLowerCase();
              if (seen.has(norm)) { toast.error(`Tier "${band.label}" has a duplicate match value "${raw}"`); return false; }
              seen.add(norm);
              if (isNaN(parseFloat(band.annual_cost))) { toast.error(`Tier "${band.label}" has an invalid cost`); return false; }
            }
          } else {
            for (let i = 0; i < bands.length; i++) {
              const band = bands[i];
              if (!band.label?.trim()) { toast.error(`Tier ${i + 1} needs a label`); return false; }
              if (isNaN(parseFloat(band.min_value))) { toast.error(`Tier "${band.label}" has an invalid minimum value`); return false; }
              if (isNaN(parseFloat(band.annual_cost))) { toast.error(`Tier "${band.label}" has an invalid cost`); return false; }
            }
          }
        } else {
          const flatCost = parseFlatMembershipCost(config.flat_cost);
          if (!flatCost.valid) {
            toast.error(flatCost.error);
            return false;
          }
        }
        return true;
      case 6:
      case 7:
      case 8:
        return true;
      default:
        return true;
    }
  };

  const handleNext = () => {
    if (validateStep(wizardStep)) {
      setWizardStep(prev => Math.min(prev + 1, 8));
    }
  };

  const handleBack = () => {
    setWizardStep(prev => Math.max(prev - 1, 1));
  };

  const handleStepClick = (step) => {
    setWizardStep(step);
  };

  // NOTE: declared here (not further down) because the ddTotalMismatch IIFE
  // below runs during render — referencing a const declared later throws
  // "Cannot access ... before initialization" (TDZ) and crashes the page.
  const isMemberScoped = config.structure_scope_type === 'member';
  const usesMemberDateTerm = config.term_end_mode === 'member_date_field';
  const termPolicyErrors = memberDateTermPolicyErrors(config);
  const selectedTermEndField = termEndFields.find(field => field.id === config.term_end_field_id);
  const isAnnualStructure = isAnnualTierStructure(config);
  const maxTermInstalments = config.start_mode === 'immediate'
    ? billingPeriodMonths(config.billing_period || 'annual') : 12;
  const effectiveInstalmentCount = Math.min(maxTermInstalments, Math.max(1, parseInt(config.dd_instalment_count, 10) || 12));

  // Spec: when the Direct Debit plan total differs from the annual cost the
  // admin must EXPLICITLY confirm the difference before saving (not just see
  // a warning). Flat pricing only — banded DD amounts are validated per band.
  const ddTotalMismatch = (() => {
    if (!isMemberScoped || !config.dd_enabled || config.pricing_model !== 'flat' || config.dd_pricing_policy === 'dynamic') return null;
    const annual = parseFloat(config.flat_cost);
    const monthly = parseFloat(config.dd_monthly_amount);
    const count = effectiveInstalmentCount;
    if (isNaN(annual) || isNaN(monthly)) return null;
    const planTotal = Math.round(monthly * count * 100) / 100;
    if (Math.abs(planTotal - annual) < 0.005) return null;
    return { annual, monthly, count, planTotal };
  })();

  const handleSave = () => {
    const isFlat = config.pricing_model === 'flat';
    const isImmediate = config.start_mode === 'immediate';
    const parsedFlatCost = isFlat ? parseFlatMembershipCost(config.flat_cost) : null;

    if (usesMemberDateTerm) {
      const errors = [...termPolicyErrors];
      if (termEndFieldsFailed) errors.push('Member date fields could not be loaded. Retry before saving; your saved field selection has been kept.');
      else if (loadingTermEndFields || fetchingTermEndFields) errors.push('Wait for member date fields to finish loading before saving.');
      else if (!selectedTermEndField) errors.push('The selected member date field is unavailable. Choose an active member date field before saving.');
      if (errors.length) {
        setFieldErrors(prev => ({ ...prev, term_end_mode: errors.join(' ') }));
        toast.error(errors[0]);
        setWizardStep(3);
        return;
      }
    }

    if (config.dd_enabled && (!config.dd_collection_end_policy || !config.dd_pricing_policy)) {
      toast.error('Choose both Direct Debit collection policies before saving.');
      setWizardStep(6);
      return;
    }
    if (config.dd_enabled && config.dd_pricing_policy === 'dynamic' && config.dd_invoicing_mode !== 'per_instalment') {
      toast.error('Dynamic Direct Debit pricing requires per-instalment invoicing. Select that invoicing mode explicitly.');
      setWizardStep(6);
      return;
    }

    if (parsedFlatCost && !parsedFlatCost.valid) {
      toast.error(parsedFlatCost.error);
      setWizardStep(5);
      return;
    }

    if (ddTotalMismatch && !ddTotalConfirmed) {
      toast.error('The Direct Debit plan total differs from the annual cost. Tick the confirmation box in the Direct Debit settings to save.');
      return;
    }

    const { free_period_enabled: _fpe, ...configWithoutUiFlags } = config;
    const ddEnabled = isMemberScoped && !!config.dd_enabled;
    const payload = {
      config: {
        ...configWithoutUiFlags,
        ...termEndFieldsFromConfig(config),
        dd_enabled: ddEnabled,
        card_monthly_enabled: isMemberScoped && !!config.card_monthly_enabled,
        dd_instalment_count: (ddEnabled || (isMemberScoped && config.card_monthly_enabled)) ? effectiveInstalmentCount : (config.dd_instalment_count ?? 12),
        dd_monthly_amount: (ddEnabled || (isMemberScoped && config.card_monthly_enabled)) && isFlat && config.dd_monthly_amount !== '' && config.dd_monthly_amount != null ? parseFloat(config.dd_monthly_amount) : null,
        dd_collection_day: parseInt(config.dd_collection_day, 10) || 1,
        dd_grace_days: parseInt(config.dd_grace_days, 10) || 0,
        dd_arrears_policy: config.dd_arrears_policy || 'manual_review',
        dd_arrears_fallback_role_id: config.dd_arrears_policy === 'restrict'
          ? config.dd_arrears_fallback_role_id
          : null,
        monthly_post_grace_collection_policy: config.monthly_post_grace_collection_policy || 'stop_collecting',
        renewal_open_days: parseInt(config.renewal_open_days, 10),
        renewal_grace_days: parseInt(config.renewal_grace_days, 10),
        renewal_disable_login: config.renewal_disable_login === true,
        renewal_change_role: config.renewal_change_role === true,
        renewal_fallback_role_id: config.renewal_change_role ? config.renewal_fallback_role_id : null,
        id: isCreatingNew ? undefined : config.id,
        prorata_enabled: isImmediate ? false : config.prorata_enabled,
        rollover_enabled: isImmediate ? false : config.rollover_enabled,
        pricing_model: config.pricing_model,
        start_mode: config.start_mode,
        flat_cost: isFlat ? parsedFlatCost.value : undefined,
        flat_vat_rate: isFlat ? (config.flat_vat_rate || null) : null,
        nominal_code: isFlat ? ((config.nominal_code || '').trim() || null) : null,
        xero_project_code: (config.xero_project_code || '').trim() || null,
      },
      bands: isFlat ? [] : bands.map(b => {
        const matchValue = b.match_value != null && String(b.match_value).trim() !== '' ? String(b.match_value).trim() : null;
        return {
          label: b.label,
          min_value: matchValue ? null : (parseFloat(b.min_value) || 0),
          max_value: matchValue ? null : (b.max_value !== '' && b.max_value !== null && b.max_value !== undefined ? parseFloat(b.max_value) : null),
          match_value: matchValue,
          annual_cost: parseFloat(b.annual_cost) || 0,
          vat_rate: b.vat_rate || null,
          nominal_code: (b.nominal_code || '').trim() || null,
          dd_monthly_amount: b.dd_monthly_amount !== '' && b.dd_monthly_amount != null && !isNaN(parseFloat(b.dd_monthly_amount)) ? parseFloat(b.dd_monthly_amount) : null,
        };
      }),
      discounts: discounts.map(d => ({
        field_id: d.field_id,
        field_label: d.field_label || null,
        match_condition: d.match_condition || 'equals',
        match_value: d.match_value || '',
        discount_type: d.discount_type || 'percentage',
        discount_value: parseFloat(d.discount_value) || 0,
        label: d.label || null,
      })),
      vatOverrides: vatOverrides.map(v => ({
        field_id: v.field_id,
        field_label: v.field_label || null,
        match_condition: v.match_condition || 'equals',
        match_value: v.match_value || '',
        vat_rate: v.vat_rate || null,
        label: v.label || null,
      })),
      reminders: reminders.map(r => ({
        label: r.label || null,
        offset_value: parseInt(r.offset_value, 10) || 0,
        offset_unit: r.offset_unit === 'weeks' ? 'weeks' : 'days',
        direction: r.direction === 'after' ? 'after' : 'before',
        email_template_id: r.email_template_id || null,
        recipient_role_ids: Array.isArray(r.recipient_role_ids) ? r.recipient_role_ids : [],
        is_active: r.is_active !== false,
      })),
    };

    saveMutation.mutate(payload);
  };

  const addReminder = () => {
    setReminders(prev => [...prev, {
      id: `new-${Date.now()}-${Math.random()}`,
      label: '',
      offset_value: '7',
      offset_unit: 'days',
      direction: 'before',
      email_template_id: null,
      recipient_role_ids: [],
      is_active: true,
    }]);
    setHasChanges(true);
  };

  const updateReminder = (index, key, value) => {
    setReminders(prev => prev.map((r, i) => i === index ? { ...r, [key]: value } : r));
    setHasChanges(true);
  };

  const removeReminder = (index) => {
    setReminders(prev => prev.filter((_, i) => i !== index));
    setHasChanges(true);
  };

  const toggleReminderRole = (index, roleId, checked) => {
    setReminders(prev => prev.map((r, i) => {
      if (i !== index) return r;
      const current = Array.isArray(r.recipient_role_ids) ? r.recipient_role_ids : [];
      const updated = checked
        ? Array.from(new Set([...current, roleId]))
        : current.filter(id => id !== roleId);
      return { ...r, recipient_role_ids: updated };
    }));
    setHasChanges(true);
  };

  const ddFieldsFromConfig = (c) => ({
    dd_enabled: c?.dd_enabled ?? false,
    dd_policy_version: c?.dd_policy_version ?? null,
    dd_collection_end_policy: c?.dd_collection_end_policy ?? null,
    dd_pricing_policy: c?.dd_pricing_policy ?? null,
    dd_instalment_count: c?.dd_instalment_count ?? 12,
    dd_monthly_amount: c?.dd_monthly_amount ?? null,
    dd_first_collection_rule: ['earliest', 'nominated_day', 'anniversary'].includes(c?.dd_first_collection_rule)
      ? c.dd_first_collection_rule : 'earliest',
    dd_collection_day: c?.dd_collection_day ?? 1,
    dd_activation_rule: ['mandate', 'first_payment', 'manual'].includes(c?.dd_activation_rule)
      ? c.dd_activation_rule : 'first_payment',
    dd_auto_renew: c?.dd_auto_renew ?? true,
    dd_grace_days: c?.dd_grace_days ?? 7,
    dd_arrears_policy: ['keep_active', 'restrict', 'suspend', 'manual_review', 'cancel_at_period_end'].includes(c?.dd_arrears_policy)
      ? c.dd_arrears_policy : 'manual_review',
    dd_arrears_fallback_role_id: c?.dd_arrears_fallback_role_id || null,
    monthly_post_grace_collection_policy: ['stop_collecting', 'continue_catch_up'].includes(c?.monthly_post_grace_collection_policy)
      ? c.monthly_post_grace_collection_policy : 'stop_collecting',
    dd_terms_version: c?.dd_terms_version || 'v1',
    dd_migration_enabled: c?.dd_migration_enabled === true,
    card_monthly_enabled: c?.card_monthly_enabled === true,
    dd_invoicing_mode: c?.dd_invoicing_mode === 'per_instalment' ? 'per_instalment' : 'annual',
  });

  const renewalFieldsFromConfig = (c) => ({
    ...termEndFieldsFromConfig(c),
    renewal_open_days: c?.renewal_open_days ?? 0,
    renewal_grace_days: c?.renewal_grace_days ?? 0,
    renewal_disable_login: c?.renewal_disable_login === true,
    renewal_change_role: c?.renewal_change_role === true,
    renewal_fallback_role_id: c?.renewal_fallback_role_id || null,
  });

  const handleCreateNew = () => {
    activeConfigRequestRef.current += 1;
    const currentConfig = config;
    setIsCreatingNew(true);
    setPageMode('editor');
    setViewingHistorical(null);
    setConfig({
      id: null,
      name: '',
      field_source: currentConfig?.field_source || '',
      field_id: currentConfig?.field_id || null,
      field_name: currentConfig?.field_name || null,
      currency: currentConfig?.currency || 'GBP',
      billing_period: currentConfig?.billing_period || 'annual',
      is_active: true,
      effective_from: getTodayStr(),
      membership_start_month: currentConfig?.membership_start_month ?? 1,
      membership_start_day: currentConfig?.membership_start_day ?? 1,
      prorata_enabled: currentConfig?.prorata_enabled ?? false,
      free_period_enabled: !!(currentConfig?.free_period_amount),
      free_period_amount: currentConfig?.free_period_amount ?? null,
      free_period_unit: currentConfig?.free_period_unit ?? null,
      rollover_enabled: currentConfig?.rollover_enabled ?? false,
      structure_field_id: null,
      structure_match_value: null,
      structure_scope_type: 'organization',
      pricing_model: currentConfig?.pricing_model || 'tiered',
      start_mode: currentConfig?.start_mode || 'fixed_date',
      flat_cost: currentConfig?.flat_cost ?? null,
      invoice_description: currentConfig?.invoice_description || null,
      auto_approve_fees: false,
      online_card_payment: false,
      ...renewalFieldsFromConfig(null),
      ...ddFieldsFromConfig(null),
      invoice_address_field: null,
      invoice_recipients: { invoicing_email: true, primary_contact: true, role_ids: [] },
      fee_link_email_template_id: null,
    });
    if (bands.length > 0) {
      setBands(bands.map(b => ({
        ...b,
        id: `new-${Date.now()}-${Math.random()}`,
        min_value: b.min_value != null ? b.min_value.toString() : '',
        max_value: b.max_value != null ? b.max_value.toString() : '',
        annual_cost: b.annual_cost?.toString() || '0',
        match_value: b.match_value ?? '',
        dd_monthly_amount: b.dd_monthly_amount != null ? b.dd_monthly_amount.toString() : '',
      })));
    } else {
      setBands([]);
    }
    if (discounts.length > 0) {
      setDiscounts(discounts.map(d => ({
        ...d,
        id: `new-${Date.now()}-${Math.random()}`,
        discount_value: d.discount_value?.toString() || '0',
      })));
    } else {
      setDiscounts([]);
    }
    if (vatOverrides.length > 0) {
      setVatOverrides(vatOverrides.map(v => ({
        ...v,
        id: `new-${Date.now()}-${Math.random()}`,
      })));
    } else {
      setVatOverrides([]);
    }
    if (reminders.length > 0) {
      setReminders(reminders.map(r => ({
        ...r,
        id: `new-${Date.now()}-${Math.random()}`,
        offset_value: r.offset_value?.toString() ?? '0',
      })));
    } else {
      setReminders([]);
    }
    setHasChanges(true);
    setWizardStep(1);
  };

  const handleDuplicateHistorical = async (configId) => {
    const requestId = ++activeConfigRequestRef.current;
    try {
      const response = await fetch(`/api/membership/tiers?configId=${configId}`, { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch config');
      const data = await response.json();
      if (requestId !== activeConfigRequestRef.current) return;
      const c = data?.config;
      if (!c) throw new Error('No config returned');

      const today = getTodayStr();
      const genId = () => `new-${Date.now()}-${Math.random()}`;

      setIsCreatingNew(true);
      setPageMode('editor');
      setViewingHistorical(null);
      setSelectedActiveConfigId(null);
      setConfig({
        id: null,
        name: c.name || '',
        field_source: c.field_source || '',
        field_id: c.field_id || null,
        field_name: c.field_name || null,
        currency: c.currency || 'GBP',
        billing_period: c.billing_period || 'annual',
        is_active: true,
        effective_from: today,
        membership_start_month: c.membership_start_month ?? 1,
        membership_start_day: c.membership_start_day ?? 1,
        prorata_enabled: c.prorata_enabled ?? false,
        free_period_enabled: !!(c.free_period_amount),
        free_period_amount: c.free_period_amount ?? null,
        free_period_unit: c.free_period_unit ?? null,
        rollover_enabled: c.rollover_enabled ?? false,
        structure_field_id: c.structure_field_id || null,
        structure_match_value: c.structure_match_value || null,
        structure_scope_type: c.structure_scope_type || 'organization',
        pricing_model: c.pricing_model || 'tiered',
        start_mode: c.start_mode || 'fixed_date',
        flat_cost: c.flat_cost ?? null,
        flat_vat_rate: c.flat_vat_rate || null,
        nominal_code: c.nominal_code || null,
        xero_project_code: c.xero_project_code || null,
        invoice_description: c.invoice_description || null,
        auto_approve_fees: c.auto_approve_fees ?? false,
        online_card_payment: c.online_card_payment ?? false,
        ...renewalFieldsFromConfig(c),
        ...ddFieldsFromConfig(c),
        invoice_address_field: c.invoice_address_field_id || (c.invoice_address_field_name ? `core:${c.invoice_address_field_name}` : null),
        invoice_recipients: deriveInvoiceRecipients(c),
        fee_link_email_template_id: c.fee_link_email_template_id || null,
      });
      setBands((data.bands || []).map(b => ({
        ...b,
        id: genId(),
        min_value: b.min_value != null ? b.min_value.toString() : '',
        max_value: b.max_value != null ? b.max_value.toString() : '',
        annual_cost: b.annual_cost?.toString() || '0',
        match_value: b.match_value ?? '',
        dd_monthly_amount: b.dd_monthly_amount != null ? b.dd_monthly_amount.toString() : '',
      })));
      setDiscounts((data.discounts || []).map(d => ({
        ...d,
        id: genId(),
        discount_value: d.discount_value?.toString() || '0',
      })));
      setVatOverrides((data.vatOverrides || []).map(v => ({
        ...v,
        id: genId(),
      })));
      setReminders((data.reminders || []).map(r => ({
        ...r,
        id: genId(),
        offset_value: r.offset_value?.toString() ?? '0',
      })));
      setHasChanges(true);
      setShowPreview(false);
      setWizardStep(1);
      toast.success('Duplicated — review and save to create the new structure');
    } catch (err) {
      toast.error('Failed to load this tier structure');
    }
  };

  const handleSwitchActiveConfig = async (configId) => {
    if (configId === selectedActiveConfigId && !viewingHistorical && !isCreatingNew) {
      setPageMode('editor');
      return;
    }
    const requestId = ++activeConfigRequestRef.current;
    try {
      const response = await fetch(`/api/membership/tiers?configId=${configId}`, { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch config');
      const data = await response.json();
      if (requestId !== activeConfigRequestRef.current) return;
      if (data.config) {
        loadConfigIntoState(data.config, data.bands, data.discounts, data.vatOverrides, data.reminders);
        setSelectedActiveConfigId(configId);
        setViewingHistorical(null);
        setIsCreatingNew(false);
        setPageMode('editor');
      setWizardStep(8);
      }
    } catch (err) {
      toast.error('Failed to load this tier structure');
    }
  };

  const handleViewHistorical = (configId) => {
    activeConfigRequestRef.current += 1;
    setViewingHistorical(configId);
    setIsCreatingNew(false);
    setPageMode('editor');
    setShowPreview(false);
      setWizardStep(8);
  };

  const handleBackToStructureList = () => {
    activeConfigRequestRef.current += 1;
    setPageMode('list');
    setShowPreview(false);
  };

  const selectedFieldKey = config.field_source === 'core'
    ? `core:${config.field_name}`
    : config.field_id || '';

  const selectedFieldLabel = useMemo(() => {
    if (config.field_source === 'core') return config.field_name === 'member_count' ? 'Member Count' : config.field_name;
    const field = availableFields.find(f => f.id === config.field_id);
    return field?.label || field?.name || config.field_name || '';
  }, [config, availableFields]);

  const selectedBasisField = useMemo(() => {
    if (config.field_source === 'core') return null;
    return availableFields.find(f => f.id === config.field_id) || null;
  }, [config.field_source, config.field_id, availableFields]);

  const TEXT_BASIS_TYPES = ['text', 'textarea', 'long_text', 'string', 'select', 'dropdown', 'radio', 'picklist'];
  const isTextBasisField = useMemo(() => {
    if (!selectedBasisField) return false;
    return TEXT_BASIS_TYPES.includes(String(selectedBasisField.field_type || '').toLowerCase());
  }, [selectedBasisField]);

  const basisFieldOptions = useMemo(() => {
    if (!selectedBasisField?.options) return [];
    try {
      const opts = typeof selectedBasisField.options === 'string'
        ? JSON.parse(selectedBasisField.options)
        : selectedBasisField.options;
      if (Array.isArray(opts)) {
        return opts.map(o => {
          if (typeof o === 'string') return { value: o, label: o };
          return { value: o.value ?? o.label ?? '', label: o.label ?? o.value ?? '' };
        }).filter(o => o.value !== '');
      }
    } catch {}
    return [];
  }, [selectedBasisField]);

  // isMemberScoped is declared further up (above ddTotalMismatch) — see note there.

  const filteredPreviewOrgs = useMemo(() => {
    const items = isMemberScoped
      ? [...(previewData?.members || []), ...(previewData?.unmapped || [])]
      : [...(previewData?.organizations || []), ...(previewData?.unmapped || [])];
    if (!previewSearch) return items;
    const q = previewSearch.toLowerCase();
    return items.filter(o => o.name.toLowerCase().includes(q));
  }, [previewData, previewSearch, isMemberScoped]);

  const selectedStructureField = useMemo(() => {
    if (!config.structure_field_id) return null;
    return structureFields.find(f => f.id === config.structure_field_id);
  }, [config.structure_field_id, structureFields]);

  const structureFieldOptions = useMemo(() => {
    if (!selectedStructureField) return [];
    if (selectedStructureField.options) {
      try {
        const opts = typeof selectedStructureField.options === 'string'
          ? JSON.parse(selectedStructureField.options)
          : selectedStructureField.options;
        if (Array.isArray(opts)) return opts.map(o => typeof o === 'string' ? o : o.label || o.value || '');
      } catch {}
    }
    return [];
  }, [selectedStructureField]);

  const handleExportCsv = () => {
    if (!previewData) return;
    const allItems = isMemberScoped
      ? [...(previewData.members || []), ...(previewData.unmapped || [])]
      : [...(previewData.organizations || []), ...(previewData.unmapped || [])];
    const symbol = getCurrencySymbol(config.currency);
    const periodLabel = config.billing_period === 'annual' ? 'Annual' : config.billing_period === 'monthly' ? 'Monthly' : 'Quarterly';
    const entityLabel = isMemberScoped ? 'Member' : 'Organisation';
    const headers = [entityLabel, 'Status', selectedFieldLabel || 'Field Value', 'Tier', `${periodLabel} Cost (${symbol})`];
    const rows = allItems.map(item => [
      sampleLabel(item.name, item.id),
      item.status || '',
      item.fieldValue ?? 'N/A',
      item.tierLabel || 'Unmapped',
      item.annualCost != null ? item.annualCost.toFixed(2) : '',
    ]);
    const csv = [headers.join(','), ...rows.map(r => r.map(v => `"${v}"`).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `membership-tiers-preview-${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const historyItems = tierData?.history || [];
  const filteredStructures = useMemo(() => filterTierStructures(historyItems, structureSearch, {
    formatDate,
    getFieldLabel: item => {
      const field = structureFields.find(candidate => candidate.id === item.structure_field_id);
      return field?.label || field?.name;
    },
  }), [historyItems, structureSearch, structureFields]);
  const groupedStructures = useMemo(() => groupTierStructures(filteredStructures), [filteredStructures]);

  if (!accessChecked) {
    return <div className="p-6 flex items-center justify-center h-full"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" /></div>;
  }

  const currencySymbol = getCurrencySymbol(config.currency);
  const isHistoricalView = isHistoricalTierSelection(viewingHistorical, historyItems);
  const loadedSelectionId = viewingHistorical || selectedActiveConfigId;
  const isReadOnlyView = isTierSelectionReadOnly(loadedSelectionId, historyItems);
  const isLoadingSelectedConfig = !!viewingHistorical && historicalData?.config?.id !== viewingHistorical;
  const isEditable = !isReadOnlyView && !isLoadingSelectedConfig;
  const showDdBandColumn = isMemberScoped && !!config.dd_enabled && config.pricing_model === 'tiered';
  const bandGridClass = isTextBasisField
    ? (showDdBandColumn ? 'md:grid-cols-[1fr_1fr_130px_130px_150px_40px]' : 'md:grid-cols-[1fr_1fr_130px_150px_40px]')
    : (showDdBandColumn ? 'md:grid-cols-[1fr_100px_100px_130px_130px_150px_40px]' : 'md:grid-cols-[1fr_100px_100px_130px_150px_40px]');
  const periodLabel = config.billing_period === 'annual' ? 'Annual' : config.billing_period === 'monthly' ? 'Monthly' : 'Quarterly';
  const loadedHistoryItem = historyItems.find(item => item.id === (viewingHistorical || selectedActiveConfigId));
  const loadedLifecycle = isCreatingNew ? 'new' : getTierLifecycle(loadedHistoryItem || config);
  const loadedStatusLabel = isCreatingNew ? 'New structure' : TIER_LIFECYCLE[loadedLifecycle].label;
  const loadedContextConfig = isLoadingSelectedConfig && loadedHistoryItem ? loadedHistoryItem : config;
  const loadedName = isCreatingNew ? (config.name || 'Untitled structure') : (loadedContextConfig.name || 'Untitled structure');
  const loadedScopeLabel = getTierScopeLabel(
    loadedContextConfig,
    isLoadingSelectedConfig ? loadedContextConfig.structure_field_name : (selectedStructureField?.label || selectedStructureField?.name),
  );
  const loadedEffectivePeriod = isCreatingNew
    ? (config.effective_from ? `Planned from ${formatDate(config.effective_from)}` : 'Effective date not set')
    : getTierEffectivePeriod({ ...loadedHistoryItem, ...loadedContextConfig }, formatDate);

  const renderStep1 = () => (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Structure Scope</CardTitle>
        <p className="text-sm text-muted-foreground">Define the name, start date, and scope of this tier structure</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label>Structure Name</Label>
            <Input
              value={config.name}
              onChange={(e) => handleConfigChange('name', e.target.value)}
              placeholder="e.g. 2025/26 Pricing"
              disabled={!isEditable}
              data-testid="input-config-name"
            />
          </div>
          <div className="space-y-2">
            <Label>Effective From</Label>
            <Input
              type="date"
              value={config.effective_from}
              onChange={(e) => handleConfigChange('effective_from', e.target.value)}
              disabled={!isEditable}
              data-testid="input-effective-from"
            />
            <p className="text-xs text-muted-foreground">
              The previous version in this scope ends automatically the day before this date.
              Scheduled versions are retained. This does not change purchased terms or the membership-year cycle.
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <Label>Description for invoice</Label>
          <Input
            value={config.invoice_description || ''}
            onChange={(e) => handleConfigChange('invoice_description', e.target.value)}
            placeholder='e.g. Annual membership fees for {year}'
            disabled={!isEditable}
            data-testid="input-invoice-description"
          />
          <p className="text-xs text-muted-foreground">
            Replaces the default "Membership subscription for ..." line on Xero invoices. Use {'{year}'} to insert the membership year. Leave blank to use the default.
          </p>
        </div>

        <div className="border-t pt-4 mt-2">
          <h3 className="text-sm font-medium mb-3">Structure Scope</h3>
          <p className="text-sm text-muted-foreground mb-3">
            Optionally scope this tier structure to {config.structure_scope_type === 'member' ? 'members' : 'organisations'} with a specific field value. This allows multiple active tier structures for different {config.structure_scope_type === 'member' ? 'member' : 'organisation'} types.
          </p>
          {!isCreatingNew && (
            <p className="text-xs text-muted-foreground mb-3">
              Duplicate this structure to change its scope. Existing versions stay in their original timeline.
            </p>
          )}
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Scope Type</Label>
              <Select
                value={config.structure_scope_type || 'organization'}
                onValueChange={(v) => {
                  handleConfigChange('structure_scope_type', v);
                  handleConfigChange('structure_field_id', null);
                  handleConfigChange('structure_match_value', null);
                  handleConfigChange('invoice_address_field', null);
                }}
                disabled={!isEditable || !isCreatingNew}
              >
                <SelectTrigger data-testid="select-structure-scope-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="organization">Organisation Field</SelectItem>
                  <SelectItem value="member">Member Field</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Scope by {config.structure_scope_type === 'member' ? 'Member' : 'Organisation'} Field</Label>
                <Select
                  value={config.structure_field_id || '__none'}
                  onValueChange={(v) => {
                    if (v === '__none') {
                      handleConfigChange('structure_field_id', null);
                      handleConfigChange('structure_match_value', null);
                    } else {
                      handleConfigChange('structure_field_id', v);
                      handleConfigChange('structure_match_value', null);
                    }
                  }}
                  disabled={!isEditable || !isCreatingNew}
                >
                  <SelectTrigger data-testid="select-structure-field">
                    <SelectValue placeholder="No scope (applies to all)" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">No scope (applies to all)</SelectItem>
                    {structureFields.map(field => (
                      <SelectItem key={field.id || field.name} value={field.id} data-testid={`option-structure-field-${field.name}`}>
                        {field.label || field.name}
                        {field.is_core && <span className="text-muted-foreground ml-1">(Core)</span>}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {config.structure_field_id && (
                <div className="space-y-2">
                  <Label>Match Value</Label>
                  {structureFieldOptions.length > 0 ? (
                    <Select
                      value={config.structure_match_value || ''}
                      onValueChange={(v) => handleConfigChange('structure_match_value', v)}
                      disabled={!isEditable || !isCreatingNew}
                    >
                      <SelectTrigger data-testid="select-structure-match-value">
                        <SelectValue placeholder="Select a value" />
                      </SelectTrigger>
                      <SelectContent>
                        {structureFieldOptions.map(opt => (
                          <SelectItem key={opt} value={opt}>{opt}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input
                      value={config.structure_match_value || ''}
                      onChange={(e) => handleConfigChange('structure_match_value', e.target.value)}
                      placeholder="Enter the value to match"
                      disabled={!isEditable || !isCreatingNew}
                      data-testid="input-structure-match-value"
                    />
                  )}
                  <p className="text-sm text-muted-foreground">
                    Only {config.structure_scope_type === 'member' ? 'members' : 'organisations'} whose "{selectedStructureField?.label || selectedStructureField?.name || 'field'}" matches this value will use this tier structure
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>

        {config.structure_scope_type !== 'member' && (() => {
          const recipients = config.invoice_recipients || { invoicing_email: false, primary_contact: false, role_ids: [] };
          const roleIds = Array.isArray(recipients.role_ids) ? recipients.role_ids : [];
          const updateRecipients = (patch) => {
            handleConfigChange('invoice_recipients', {
              invoicing_email: !!recipients.invoicing_email,
              primary_contact: !!recipients.primary_contact,
              role_ids: roleIds,
              ...patch,
            });
          };
          const toggleRole = (roleId, checked) => {
            const next = checked
              ? [...new Set([...roleIds, roleId])]
              : roleIds.filter((id) => id !== roleId);
            updateRecipients({ role_ids: next });
          };
          const items = [
            {
              id: '__invoicing_email',
              label: 'Organisation invoicing email',
              hint: "Sends to each organisation's configured invoicing email.",
              checked: !!recipients.invoicing_email,
              onChange: (v) => updateRecipients({ invoicing_email: v }),
            },
            {
              id: '__primary_contact',
              label: 'Primary contact',
              hint: "Sends to the organisation's primary contact member.",
              checked: !!recipients.primary_contact,
              onChange: (v) => updateRecipients({ primary_contact: v }),
            },
            ...invoiceRecipientRoles.map((role) => ({
              id: role.id,
              label: role.name,
              hint: null,
              checked: roleIds.includes(role.id),
              onChange: (v) => toggleRole(role.id, v),
            })),
          ];
          const anyChecked = items.some((it) => it.checked);
          return (
            <div className="border-t pt-4 mt-2 space-y-4">
              <h3 className="text-sm font-medium mb-3">Invoice Recipients</h3>
              <p className="text-sm text-muted-foreground">
                Pick everyone who should receive membership invoices and fee-payment emails for each organisation. Tick at least one entry.
              </p>
              <div className="space-y-2">
                <div className="border rounded-md p-3 space-y-2 max-h-64 overflow-y-auto">
                  {items.map((item) => (
                    <div key={item.id} className="flex items-start gap-2">
                      <Checkbox
                        id={`invoice-recipient-${item.id}`}
                        checked={item.checked}
                        onCheckedChange={(c) => item.onChange(!!c)}
                        disabled={!isEditable}
                        data-testid={`checkbox-invoice-recipient-${item.id}`}
                      />
                      <div className="flex-1">
                        <label htmlFor={`invoice-recipient-${item.id}`} className="text-sm cursor-pointer">
                          {item.label}
                        </label>
                        {item.hint && (
                          <p className="text-xs text-muted-foreground mt-0.5">{item.hint}</p>
                        )}
                      </div>
                    </div>
                  ))}
                  {invoiceRecipientRoles.length === 0 && (
                    <p className="text-xs text-muted-foreground">No member roles defined yet — use the two entries above.</p>
                  )}
                </div>
                {!anyChecked && (
                  <p className="text-xs text-warning">Pick at least one recipient. Save will be blocked otherwise.</p>
                )}
                <p className="text-xs text-muted-foreground">
                  If every selected entry resolves to no email (e.g. the org's invoicing email is blank and selected roles are unfilled), we fall back to the invoicing email then primary contact so renewals are never silently dropped.
                </p>
              </div>
            </div>
          );
        })()}

      </CardContent>
    </Card>
  );

  const renderStep6 = () => (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <CreditCard className="w-5 h-5" />
          Payment
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Configure how membership fees are approved, invoiced, and collected.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-4">
            <h3 className="text-sm font-medium mb-3">Payment Settings</h3>
            <div className="flex items-center justify-between gap-3">
              <div>
                <Label>Auto-approve fees</Label>
                <p className="text-sm text-muted-foreground mt-0.5">
                  Automatically approve membership fees when {config.structure_scope_type === 'member' ? 'a member' : 'an organisation'} matching this scope is created, allowing immediate payment without admin review.
                </p>
              </div>
              <Switch
                checked={config.auto_approve_fees}
                onCheckedChange={(v) => handleConfigChange('auto_approve_fees', v)}
                disabled={!isEditable}
                data-testid="switch-auto-approve-fees"
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <div>
                <Label>Online card payment</Label>
                <p className="text-sm text-muted-foreground mt-0.5">
                  {config.structure_scope_type === 'member' ? 'Members pay' : 'Organisations pay'} by card online. Hides renewal scheduling and purchase order controls in the admin view.
                </p>
              </div>
              <Switch
                checked={config.online_card_payment}
                onCheckedChange={(v) => handleConfigChange('online_card_payment', v)}
                disabled={!isEditable}
                data-testid="switch-online-card-payment"
              />
            </div>
            {isMemberScoped && (
              <div className="space-y-4 border-t pt-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <Label className="flex items-center gap-2"><Landmark className="w-4 h-4" /> Monthly Direct Debit</Label>
                    <p className="text-sm text-muted-foreground mt-0.5">
                      Let members pay their membership term in monthly instalments by Direct Debit (GoCardless). For immediate-start memberships, the Pricing tab Billing Period sets the renewal date; monthly payments do not shorten that term.
                    </p>
                  </div>
                  <Switch
                    checked={!!config.dd_enabled}
                    onCheckedChange={(v) => handleConfigChange('dd_enabled', v)}
                    disabled={!isEditable}
                    data-testid="switch-dd-enabled"
                  />
                </div>
                {config.dd_enabled && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="space-y-2">
                        <Label>Instalments</Label>
                        <Input
                          type="number"
                          min="1"
                          max={maxTermInstalments}
                          value={effectiveInstalmentCount}
                          onChange={(e) => handleConfigChange('dd_instalment_count', e.target.value)}
                          disabled={!isEditable}
                          data-testid="input-dd-instalment-count"
                        />
                      </div>
                      {config.pricing_model === 'flat' && (
                        <div className="space-y-2">
                          <Label>Monthly amount ({currencySymbol})</Label>
                          <Input
                            type="number"
                            step="0.01"
                            value={config.dd_monthly_amount ?? ''}
                            onChange={(e) => handleConfigChange('dd_monthly_amount', e.target.value)}
                            placeholder="0.00"
                            disabled={!isEditable}
                            data-testid="input-dd-monthly-amount"
                          />
                        </div>
                      )}
                      <div className="space-y-2">
                        <div className="flex items-center gap-1">
                          <Label>Grace period (days)</Label>
                          <ScheduleSettingHelp label="Grace period" testId="help-dd-grace-days">
                            <p>This is the overall recovery window after a collection fails. It is not the delay between automatic retry attempts.</p>
                            <p>Set retry timing and maximum attempts in <a className="font-medium text-primary underline" href="/admin/integrations">Admin integrations</a>.</p>
                          </ScheduleSettingHelp>
                        </div>
                        <Input
                          type="number"
                          min="0"
                          value={config.dd_grace_days ?? 7}
                          onChange={(e) => handleConfigChange('dd_grace_days', e.target.value)}
                          disabled={!isEditable}
                          data-testid="input-dd-grace-days"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="space-y-2">
                        <div className="flex items-center gap-1">
                          <Label>First collection</Label>
                          <ScheduleSettingHelp label="First collection" testId="help-dd-first-collection">
                            <p>Controls the first eligible debit date after the mandate becomes active and the subscription is created.</p>
                            <p>Choose the earliest available date, a nominated day from 1–28, or the membership anniversary. Bank processing can move the final collection date.</p>
                          </ScheduleSettingHelp>
                        </div>
                        <Select
                          value={config.dd_first_collection_rule || 'earliest'}
                          onValueChange={(v) => handleConfigChange('dd_first_collection_rule', v)}
                          disabled={!isEditable}
                        >
                          <SelectTrigger data-testid="select-dd-first-collection">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="earliest">Earliest possible</SelectItem>
                            <SelectItem value="nominated_day">Nominated day of month</SelectItem>
                            <SelectItem value="anniversary">Membership anniversary</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      {config.dd_first_collection_rule === 'nominated_day' && (
                        <div className="space-y-2">
                          <Label>Collection day</Label>
                          <Input
                            type="number"
                            min="1"
                            max="28"
                            value={config.dd_collection_day ?? 1}
                            onChange={(e) => handleConfigChange('dd_collection_day', e.target.value)}
                            disabled={!isEditable}
                            data-testid="input-dd-collection-day"
                          />
                        </div>
                      )}
                      <div className="space-y-2">
                        <div className="flex items-center gap-1">
                          <Label>Membership activates</Label>
                          <ScheduleSettingHelp label="Membership activation" testId="help-dd-activation-rule">
                            <p>Choose whether access starts when the mandate becomes active, after the first successful payment, or only after an administrator approves it.</p>
                            <p>Manual approvals appear in the Direct Debit Console.</p>
                          </ScheduleSettingHelp>
                        </div>
                        <Select
                          value={config.dd_activation_rule || 'first_payment'}
                          onValueChange={(v) => handleConfigChange('dd_activation_rule', v)}
                          disabled={!isEditable}
                        >
                          <SelectTrigger data-testid="select-dd-activation-rule">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="mandate">When mandate becomes active</SelectItem>
                            <SelectItem value="first_payment">On first successful payment</SelectItem>
                            <SelectItem value="manual">Manual approval by an admin</SelectItem>
                          </SelectContent>
                        </Select>
                        {config.dd_activation_rule === 'manual' && (
                          <p className="text-xs text-muted-foreground" data-testid="text-dd-manual-activation-note">
                            Memberships will wait for approval in the Direct Debit Console before becoming active.
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="space-y-4 rounded-md border p-4" data-testid="dd-collection-policies">
                      <div className="space-y-2">
                        <Label htmlFor="dd-collection-end-policy">At the end of the billing period</Label>
                        <Select value={config.dd_collection_end_policy || ''} onValueChange={(value) => handleConfigChange('dd_collection_end_policy', value)} disabled={!isEditable}>
                          <SelectTrigger id="dd-collection-end-policy" data-testid="select-dd-collection-end-policy"><SelectValue placeholder="Choose what happens at term end" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="stop">Stop collections</SelectItem>
                            <SelectItem value="continue">Continue collections</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="dd-pricing-policy">Monthly collection amount</Label>
                        <Select value={config.dd_pricing_policy || ''} onValueChange={(value) => handleConfigChange('dd_pricing_policy', value)} disabled={!isEditable}>
                          <SelectTrigger id="dd-pricing-policy" data-testid="select-dd-pricing-policy"><SelectValue placeholder="Choose how the amount is set" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="fixed">Fixed for the membership term</SelectItem>
                            <SelectItem value="dynamic">Use the current active membership structure price</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <p className="text-sm text-muted-foreground">{directDebitPolicyText({ collectionPolicy: { version: config.dd_policy_version, end_policy: config.dd_collection_end_policy, pricing_policy: config.dd_pricing_policy } })}</p>
                      {config.dd_pricing_policy === 'dynamic' && (
                        <p className="text-sm text-warning">Dynamic pricing requires per-instalment invoicing. Select it below; an annual fixed invoice cannot represent variable collections.</p>
                      )}
                      <p className="text-xs text-muted-foreground">These settings apply to new agreements only. Existing consent is not rewritten. Membership term end and collection end are separate from the arrears policy.</p>
                    </div>
                    {config.card_monthly_enabled && <div className="flex items-center justify-between gap-3">
                      <div>
                        <Label>Automatically renew monthly card memberships</Label>
                        <p className="text-sm text-muted-foreground mt-0.5">Renew using the member’s saved Stripe card. Direct Debit continuation is controlled separately above.</p>
                      </div>
                      <Switch
                        checked={config.dd_auto_renew !== false}
                        onCheckedChange={(v) => handleConfigChange('dd_auto_renew', v)}
                        disabled={!isEditable}
                        data-testid="switch-dd-auto-renew"
                      />
                    </div>}
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <Label>Allow migration of existing members</Label>
                        <p className="text-sm text-muted-foreground mt-0.5">Let admins invite members who pay by card or invoice to switch to monthly Direct Debit from next year.</p>
                      </div>
                      <Switch
                        checked={config.dd_migration_enabled === true}
                        onCheckedChange={(v) => handleConfigChange('dd_migration_enabled', v)}
                        disabled={!isEditable}
                        data-testid="switch-dd-migration-enabled"
                      />
                    </div>
                    {ddTotalMismatch && (
                      <Alert variant="warning" data-testid="alert-dd-total-mismatch">
                        <AlertCircle className="h-4 w-4" />
                        <AlertDescription>
                          <p>
                            The Direct Debit plan total ({currencySymbol}{ddTotalMismatch.planTotal.toFixed(2)} = {ddTotalMismatch.count} x {currencySymbol}{ddTotalMismatch.monthly.toFixed(2)}) differs from the annual cost ({currencySymbol}{ddTotalMismatch.annual.toFixed(2)}). Members paying monthly will pay {ddTotalMismatch.planTotal > ddTotalMismatch.annual ? 'more' : 'less'} than the annual price.
                          </p>
                          <div className="flex items-start gap-2 mt-2">
                            <Checkbox
                              id="dd-total-confirm"
                              checked={ddTotalConfirmed}
                              onCheckedChange={(c) => setDdTotalConfirmed(!!c)}
                              disabled={!isEditable}
                              data-testid="checkbox-dd-total-confirm"
                            />
                            <label htmlFor="dd-total-confirm" className="text-sm cursor-pointer">
                              I confirm the monthly plan total is intentionally different from the annual cost. Save is blocked until confirmed.
                            </label>
                          </div>
                        </AlertDescription>
                      </Alert>
                    )}
                  </div>
                )}
                <div className="flex items-center justify-between gap-3 border-t pt-4">
                  <div>
                    <Label className="flex items-center gap-2"><CreditCard className="w-4 h-4" /> Monthly card payments</Label>
                    <p className="text-sm text-muted-foreground mt-0.5">
                      Let members pay their annual membership in monthly card instalments (Stripe). Uses the same monthly amount, instalment count, activation and grace settings as the Direct Debit plan above.
                    </p>
                  </div>
                  <Switch
                    checked={config.card_monthly_enabled === true}
                    onCheckedChange={(v) => handleConfigChange('card_monthly_enabled', v)}
                    disabled={!isEditable}
                    data-testid="switch-card-monthly-enabled"
                  />
                </div>
                {(config.dd_enabled || config.card_monthly_enabled) && (
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label>Monthly invoicing</Label>
                      <Select
                        value={config.dd_invoicing_mode === 'per_instalment' ? 'per_instalment' : 'annual'}
                        onValueChange={(v) => handleConfigChange('dd_invoicing_mode', v)}
                        disabled={!isEditable}
                      >
                        <SelectTrigger data-testid="select-dd-invoicing-mode">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="annual">Single annual invoice (payments applied monthly)</SelectItem>
                          <SelectItem value="per_instalment">Invoice per instalment (one paid invoice per collection)</SelectItem>
                        </SelectContent>
                      </Select>
                      <p className="text-sm text-muted-foreground">
                        Applies to both Direct Debit and monthly card plans. Changing this only affects newly started plans — existing plans keep the mode they signed up with.
                      </p>
                    </div>
                    <div className="space-y-2 rounded-md border p-4">
                      <div className="flex items-center gap-1">
                        <Label>After the payment grace period</Label>
                        <ScheduleSettingHelp label="Post-grace action" testId="help-dd-arrears-policy">
                          <p>This action is applied when a recurring monthly payment is still unresolved after the plan's saved grace period ends.</p>
                          <p>It applies to both Direct Debit and monthly card plans. GoCardless retry timing remains configured separately in Admin integrations.</p>
                        </ScheduleSettingHelp>
                      </div>
                      <Select
                        value={config.dd_arrears_policy || 'manual_review'}
                        onValueChange={(v) => {
                          handleConfigChange('dd_arrears_policy', v);
                          if (v !== 'restrict') handleConfigChange('dd_arrears_fallback_role_id', null);
                        }}
                        disabled={!isEditable}
                      >
                        <SelectTrigger data-testid="select-dd-arrears-policy">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="keep_active">Keep access active</SelectItem>
                          <SelectItem value="manual_review">Keep access active and flag for review</SelectItem>
                          <SelectItem value="restrict">Restrict portal features via role</SelectItem>
                          <SelectItem value="suspend">Suspend member portal access</SelectItem>
                          <SelectItem value="cancel_at_period_end">Flag cancellation at the paid-period end</SelectItem>
                        </SelectContent>
                      </Select>
                      {config.dd_arrears_policy === 'restrict' && (
                        <div className="space-y-2 border-t pt-3">
                          <Label>Role after grace period</Label>
                          <Select
                            value={config.dd_arrears_fallback_role_id || ''}
                            onValueChange={(v) => handleConfigChange('dd_arrears_fallback_role_id', v)}
                            disabled={!isEditable}
                          >
                            <SelectTrigger data-testid="select-dd-arrears-fallback-role">
                              <SelectValue placeholder="Select a workspace role" />
                            </SelectTrigger>
                            <SelectContent>
                              {invoiceRecipientRoles.filter((role) => !role.is_tenant_admin).map((role) => (
                                <SelectItem key={role.id} value={role.id}>{role.name}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {fieldErrors.dd_arrears_fallback_role_id && (
                            <p className="text-sm text-destructive">{fieldErrors.dd_arrears_fallback_role_id}</p>
                          )}
                          {!config.dd_arrears_fallback_role_id && (
                            <Alert variant="destructive" data-testid="alert-dd-arrears-role-required">
                              <AlertCircle className="h-4 w-4" />
                              <AlertDescription>
                                This legacy restriction policy has no fallback role. Choose a workspace role before saving; no role will be assigned until it is corrected.
                              </AlertDescription>
                            </Alert>
                          )}
                          <p className="text-sm text-muted-foreground">
                            After grace expires, affected members are moved to this role. Their available portal features come from the role&apos;s normal permissions, and they can still sign in.
                          </p>
                        </div>
                      )}
                      <p className="text-sm text-muted-foreground">
                        Suspend blocks member portal entry until payment recovers or an administrator resolves the arrears. Restrict changes the member role instead. Manual review and cancellation flags remain visible for administrator action and never cancel a plan immediately.
                      </p>
                    </div>
                    <div className="space-y-2 rounded-md border p-4">
                      <div className="flex items-center gap-1">
                        <Label>Collections after grace expires</Label>
                        <ScheduleSettingHelp label="Monthly collection continuation" testId="help-monthly-post-grace-collection">
                          <p>This is separate from the access action above. It is saved into each new Direct Debit or card plan when accepted.</p>
                          <p>Stop collecting leaves the missed balance visible for manual recovery. Continue and catch up adds unpaid monthly instalments to the next eligible collection.</p>
                        </ScheduleSettingHelp>
                      </div>
                      <Select value={config.monthly_post_grace_collection_policy || 'stop_collecting'} onValueChange={(v) => handleConfigChange('monthly_post_grace_collection_policy', v)} disabled={!isEditable}>
                        <SelectTrigger data-testid="select-monthly-post-grace-collection-policy"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="stop_collecting">Stop future collections; resolve balance manually</SelectItem>
                          <SelectItem value="continue_catch_up">Continue next month and collect unpaid instalments</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                )}
                {config.card_monthly_enabled && !config.dd_enabled && (
                  <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <Label>Automatically renew monthly card memberships</Label>
                      <p className="text-sm text-muted-foreground">Renew using the saved Stripe card. This setting does not control Direct Debit continuation.</p>
                    </div>
                    <Switch
                      checked={config.dd_auto_renew !== false}
                      onCheckedChange={(value) => handleConfigChange('dd_auto_renew', value)}
                      disabled={!isEditable}
                      data-testid="switch-card-auto-renew"
                    />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="space-y-2">
                      <Label>Instalments</Label>
                      <Input
                        type="number"
                        min="1"
                        max={maxTermInstalments}
                        value={effectiveInstalmentCount}
                        onChange={(e) => handleConfigChange('dd_instalment_count', e.target.value)}
                        disabled={!isEditable}
                        data-testid="input-card-instalment-count"
                      />
                    </div>
                    {config.pricing_model === 'flat' && (
                      <div className="space-y-2">
                        <Label>Monthly amount ({currencySymbol})</Label>
                        <Input
                          type="number"
                          step="0.01"
                          value={config.dd_monthly_amount ?? ''}
                          onChange={(e) => handleConfigChange('dd_monthly_amount', e.target.value)}
                          placeholder="0.00"
                          disabled={!isEditable}
                          data-testid="input-card-monthly-amount"
                        />
                      </div>
                    )}
                    <div className="space-y-2">
                      <Label>Grace period (days)</Label>
                      <Input
                        type="number"
                        min="0"
                        value={config.dd_grace_days ?? 7}
                        onChange={(e) => handleConfigChange('dd_grace_days', e.target.value)}
                        disabled={!isEditable}
                        data-testid="input-card-grace-days"
                      />
                    </div>
                  </div>
                  </div>
                )}
              </div>
            )}
          </div>
      </CardContent>
    </Card>
  );

  const renderStep2 = () => (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Tier Model</CardTitle>
        <p className="text-sm text-muted-foreground">Choose how membership pricing is determined</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card
            className={`cursor-pointer transition-colors ${config.pricing_model === 'tiered' ? 'border-primary ring-1 ring-primary' : ''}`}
            onClick={() => { handleConfigChange('pricing_model', 'tiered'); }}
            data-testid="radio-pricing-tiered"
          >
            <CardContent className="p-4 flex items-start gap-3">
              <div className={`mt-0.5 w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${config.pricing_model === 'tiered' ? 'border-primary' : 'border-muted-foreground'}`}>
                {config.pricing_model === 'tiered' && <div className="w-2 h-2 rounded-full bg-primary" />}
              </div>
              <div>
                <p className="font-medium">Tiered (based on field value)</p>
                <p className="text-sm text-muted-foreground mt-1">Pricing varies based on an organisation attribute such as member count or revenue</p>
              </div>
            </CardContent>
          </Card>
          <Card
            className={`cursor-pointer transition-colors ${config.pricing_model === 'flat' ? 'border-primary ring-1 ring-primary' : ''}`}
            onClick={() => { handleConfigChange('pricing_model', 'flat'); }}
            data-testid="radio-pricing-flat"
          >
            <CardContent className="p-4 flex items-start gap-3">
              <div className={`mt-0.5 w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${config.pricing_model === 'flat' ? 'border-primary' : 'border-muted-foreground'}`}>
                {config.pricing_model === 'flat' && <div className="w-2 h-2 rounded-full bg-primary" />}
              </div>
              <div>
                <p className="font-medium">Flat cost</p>
                <p className="text-sm text-muted-foreground mt-1">All {isMemberScoped ? 'members' : 'organisations'} pay the same fixed membership fee</p>
              </div>
            </CardContent>
          </Card>
        </div>

        {config.pricing_model === 'tiered' && (
          <div className="space-y-2 mt-4">
            <Label data-testid="label-field-selector">Based On Field</Label>
            <Select
              value={selectedFieldKey}
              onValueChange={handleFieldChange}
              disabled={!isEditable}
            >
              <SelectTrigger data-testid="select-field">
                <SelectValue placeholder={loadingFields ? "Loading fields..." : "Select a field"} />
              </SelectTrigger>
              <SelectContent>
                {availableFields.map(field => (
                  <SelectItem
                    key={field.is_core ? `core:${field.name}` : field.id}
                    value={field.is_core ? `core:${field.name}` : field.id}
                    data-testid={`option-field-${field.name}`}
                  >
                    {field.label || field.name}
                    {field.is_core && <span className="text-muted-foreground ml-1">(Core)</span>}
                  </SelectItem>
                ))}
                {availableFields.length === 0 && !loadingFields && (
                  <SelectItem value="__none" disabled>
                    No fields found
                  </SelectItem>
                )}
              </SelectContent>
            </Select>
            {selectedFieldLabel && (
              <p className="text-sm text-muted-foreground">
                Tiers will be based on each {isMemberScoped ? "member's" : "organisation's"} "{selectedFieldLabel}" value
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );

  const renderStep3 = () => (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Membership Period</CardTitle>
        <p className="text-sm text-muted-foreground">Configure when memberships start and how the year is calculated</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card
            className={`cursor-pointer transition-colors ${config.start_mode === 'fixed_date' ? 'border-primary ring-1 ring-primary' : ''}`}
            onClick={() => { handleConfigChange('start_mode', 'fixed_date'); }}
            data-testid="radio-start-fixed"
          >
            <CardContent className="p-4 flex items-start gap-3">
              <div className={`mt-0.5 w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${config.start_mode === 'fixed_date' ? 'border-primary' : 'border-muted-foreground'}`}>
                {config.start_mode === 'fixed_date' && <div className="w-2 h-2 rounded-full bg-primary" />}
              </div>
              <div>
                <p className="font-medium">Fixed membership year</p>
                <p className="text-sm text-muted-foreground mt-1">All memberships follow a set annual cycle starting on a specific date</p>
              </div>
            </CardContent>
          </Card>
          <Card
            className={`cursor-pointer transition-colors ${config.start_mode === 'immediate' ? 'border-primary ring-1 ring-primary' : ''}`}
            onClick={() => {
              handleConfigChange('start_mode', 'immediate');
              handleConfigChange('prorata_enabled', false);
              handleConfigChange('rollover_enabled', false);
            }}
            data-testid="radio-start-immediate"
          >
            <CardContent className="p-4 flex items-start gap-3">
              <div className={`mt-0.5 w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${config.start_mode === 'immediate' ? 'border-primary' : 'border-muted-foreground'}`}>
                {config.start_mode === 'immediate' && <div className="w-2 h-2 rounded-full bg-primary" />}
              </div>
              <div>
                <p className="font-medium">Start immediately</p>
                <p className="text-sm text-muted-foreground mt-1">Membership starts immediately upon creation with no fixed cycle</p>
              </div>
            </CardContent>
          </Card>
        </div>

        {config.start_mode === 'fixed_date' && (
          <div className="space-y-4 mt-4">
            <div className="space-y-2">
              <Label>Membership Year Start</Label>
              <div className="flex gap-2">
                <Select
                  value={String(config.membership_start_month)}
                  onValueChange={(v) => {
                    const newMonth = parseInt(v);
                    const maxDay = getDaysInMonth(newMonth);
                    handleConfigChange('membership_start_month', newMonth);
                    if (config.membership_start_day > maxDay) {
                      handleConfigChange('membership_start_day', maxDay);
                    }
                  }}
                  disabled={!isEditable}
                >
                  <SelectTrigger className="flex-1" data-testid="select-start-month">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MONTHS.map(m => (
                      <SelectItem key={m.value} value={String(m.value)}>{m.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={String(config.membership_start_day)}
                  onValueChange={(v) => handleConfigChange('membership_start_day', parseInt(v))}
                  disabled={!isEditable}
                >
                  <SelectTrigger className="w-20" data-testid="select-start-day">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: getDaysInMonth(config.membership_start_month) }, (_, i) => i + 1).map(d => (
                      <SelectItem key={d} value={String(d)}>{d}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <p className="text-sm text-muted-foreground">
                The date each membership year begins (e.g. 1 April)
              </p>
            </div>
            <div className="flex items-center justify-between gap-3">
              <div>
                <Label>Pro-rata Year</Label>
                <p className="text-sm text-muted-foreground mt-0.5">
                  Calculate fee based on remaining days in the membership year
                </p>
              </div>
              <Switch
                checked={config.prorata_enabled}
                onCheckedChange={(v) => handleConfigChange('prorata_enabled', v)}
                disabled={!isEditable}
                data-testid="switch-prorata"
              />
            </div>
          </div>
        )}

        {config.start_mode === 'immediate' && (
          <div className="mt-4 p-3 bg-muted/50 border rounded-md">
            <p className="text-sm text-muted-foreground">
              Membership starts immediately upon creation. Pro-rata and rollover discount are not applicable.
            </p>
          </div>
        )}

        {(isMemberScoped || usesMemberDateTerm) && (
          <div className="space-y-4 rounded-md border p-4" data-testid="term-end-policy">
            <div className="space-y-2">
              <Label htmlFor="term-end-mode">Membership term end</Label>
              <Select
                value={config.term_end_mode || 'standard'}
                onValueChange={(value) => {
                  handleConfigChange('term_end_mode', value);
                  setFieldErrors(prev => ({ ...prev, term_end_mode: null }));
                }}
                disabled={!isEditable}
              >
                <SelectTrigger id="term-end-mode" data-testid="select-term-end-mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="standard">Standard schedule</SelectItem>
                  <SelectItem value="member_date_field" disabled={!isMemberScoped}>Member date custom field</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-sm text-muted-foreground">
                Standard uses the existing schedule dates. A member date field sets each member's inclusive last day of membership; renewal is the following day and the configured renewal grace period still applies.
              </p>
            </div>
            {usesMemberDateTerm && (
              <>
                <p className="text-sm text-muted-foreground">
                  Available only for member-scoped, flat zero-cost schedules without Direct Debit, monthly card payments, pro-rata, free periods or rollover. Change any conflicting settings explicitly before saving. Selecting this option does not change prices.
                </p>
                <div className="space-y-2">
                  <Label htmlFor="term-end-field">Member date custom field</Label>
                  <Select
                    value={config.term_end_field_id || ''}
                    onValueChange={(value) => {
                      handleConfigChange('term_end_field_id', value);
                      setFieldErrors(prev => ({ ...prev, term_end_mode: null }));
                    }}
                    disabled={!isEditable || loadingTermEndFields || termEndFieldsFailed || fetchingTermEndFields}
                  >
                    <SelectTrigger id="term-end-field" data-testid="select-term-end-field">
                      <SelectValue placeholder={loadingTermEndFields ? 'Loading member date fields…' : 'Choose a member date field'} />
                    </SelectTrigger>
                    <SelectContent>
                      {config.term_end_field_id && !selectedTermEndField && (
                        <SelectItem value={config.term_end_field_id} disabled>
                          Saved field ({config.term_end_field_id}) — {termEndFieldsFailed || loadingTermEndFields ? 'not verified' : 'unavailable'}
                        </SelectItem>
                      )}
                      {termEndFields.map(field => (
                        <SelectItem key={field.id} value={field.id}>{field.label || field.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {!loadingTermEndFields && !termEndFieldsFailed && termEndFields.length === 0 && (
                    <p className="text-sm text-muted-foreground">No active member date custom fields are available. Add one in member custom field settings, then retry.</p>
                  )}
                  {!loadingTermEndFields && !termEndFieldsFailed && config.term_end_field_id && !selectedTermEndField && (
                    <p className="text-sm text-destructive" role="alert">The saved field is unavailable. Its ID has been kept; choose an active member date field before saving.</p>
                  )}
                </div>
                {termPolicyErrors.length > 0 && (
                  <Alert variant="destructive" role="alert">
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription>
                      <p className="font-medium">Before saving this term policy:</p>
                      <ul className="list-disc pl-4 mt-1">{termPolicyErrors.map(error => <li key={error}>{error}</li>)}</ul>
                    </AlertDescription>
                  </Alert>
                )}
                {fieldErrors.term_end_mode && <p className="text-sm text-destructive" role="alert">{fieldErrors.term_end_mode}</p>}
                {fieldErrors.term_end_field_id && <p className="text-sm text-destructive" role="alert">{fieldErrors.term_end_field_id}</p>}
              </>
            )}
            {termEndFieldsFailed && (
              <Alert variant="destructive" role="alert">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>
                  Member date fields could not be loaded. Any saved field selection has been kept.
                  <Button type="button" variant="outline" size="sm" className="ml-2" onClick={() => refetchTermEndFields()} disabled={fetchingTermEndFields}>
                    {fetchingTermEndFields ? 'Retrying…' : 'Retry'}
                  </Button>
                </AlertDescription>
              </Alert>
            )}
            {usesMemberDateTerm && !termEndFieldsFailed && !loadingTermEndFields && termEndFields.length === 0 && (
              <Button type="button" variant="outline" size="sm" onClick={() => refetchTermEndFields()} disabled={fetchingTermEndFields}>Reload member date fields</Button>
            )}
          </div>
        )}

        {isAnnualStructure && (
          <div className="space-y-4 rounded-md border p-4">
            <div>
              <Label className="text-base">Annual renewal policy</Label>
              <p className="text-sm text-muted-foreground mt-1">
                This policy applies to annual, non-recurring memberships. Renewal opens on the renewal date minus the number of open days, inclusive. The grace period includes the renewal date and ends after the selected number of grace days, inclusive. Members on an active recurring agreement continue through the recurring lifecycle.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="renewal-open-days">Renewal open days</Label>
                <Input
                  id="renewal-open-days"
                  type="number"
                  min="0"
                  max="366"
                  step="1"
                  value={config.renewal_open_days}
                  onChange={(e) => handleConfigChange('renewal_open_days', e.target.value === '' ? '' : Number(e.target.value))}
                  disabled={!isEditable}
                  data-testid="input-renewal-open-days"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="renewal-grace-days">Renewal grace days</Label>
                <Input
                  id="renewal-grace-days"
                  type="number"
                  min="0"
                  max="366"
                  step="1"
                  value={config.renewal_grace_days}
                  onChange={(e) => handleConfigChange('renewal_grace_days', e.target.value === '' ? '' : Number(e.target.value))}
                  disabled={!isEditable}
                  data-testid="input-renewal-grace-days"
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-3">
              <div>
                <Label>Disable login after grace period</Label>
                <p className="text-sm text-muted-foreground mt-0.5">Prevent access once the inclusive grace period has ended.</p>
              </div>
              <Switch
                checked={config.renewal_disable_login}
                onCheckedChange={(v) => handleConfigChange('renewal_disable_login', v)}
                disabled={!isEditable}
                data-testid="switch-renewal-disable-login"
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <div>
                <Label>Change role after grace period</Label>
                <p className="text-sm text-muted-foreground mt-0.5">Move the member to a fallback role when the inclusive grace period has ended.</p>
              </div>
              <Switch
                checked={config.renewal_change_role}
                onCheckedChange={(v) => {
                  handleConfigChange('renewal_change_role', v);
                  if (!v) handleConfigChange('renewal_fallback_role_id', null);
                }}
                disabled={!isEditable}
                data-testid="switch-renewal-change-role"
              />
            </div>
            {config.renewal_change_role && (
              <div className="space-y-2">
                <Label>Fallback role</Label>
                <Select
                  value={config.renewal_fallback_role_id || ''}
                  onValueChange={(v) => handleConfigChange('renewal_fallback_role_id', v)}
                  disabled={!isEditable}
                >
                  <SelectTrigger data-testid="select-renewal-fallback-role">
                    <SelectValue placeholder="Select a role" />
                  </SelectTrigger>
                  <SelectContent>
                    {invoiceRecipientRoles.map((role) => (
                      <SelectItem key={role.id} value={role.id}>{role.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {fieldErrors.renewal_fallback_role_id && <p className="text-sm text-destructive">{fieldErrors.renewal_fallback_role_id}</p>}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );

  const renderStep4 = () => (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Discounts</CardTitle>
        <p className="text-sm text-muted-foreground">Configure free periods, rollover discounts, and discount rules</p>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <Label>New Member Incentive</Label>
              <p className="text-sm text-muted-foreground mt-0.5">
                Offer new members a free period or a percentage discount when they join
              </p>
            </div>
            <Switch
              checked={config.free_period_enabled !== false && !!config.free_period_amount}
              onCheckedChange={(enabled) => {
                if (enabled) {
                  handleConfigChange('free_period_enabled', true);
                  if (!config.free_period_amount) {
                    handleConfigChange('free_period_amount', 3);
                    handleConfigChange('free_period_unit', 'months');
                  }
                } else {
                  handleConfigChange('free_period_enabled', false);
                  handleConfigChange('free_period_amount', null);
                  handleConfigChange('free_period_unit', null);
                  handleConfigChange('rollover_enabled', false);
                }
              }}
              disabled={!isEditable}
              data-testid="switch-free-period"
            />
          </div>
          {!!config.free_period_amount && (
            <div className="space-y-4 pl-4 border-l-2 border-muted">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <Card
                  className={`cursor-pointer transition-colors ${config.free_period_unit !== 'percent' ? 'border-primary ring-1 ring-primary' : ''}`}
                  onClick={() => {
                    if (!isEditable) return;
                    if (config.free_period_unit === 'percent') {
                      handleConfigChange('free_period_unit', 'months');
                      handleConfigChange('free_period_amount', 3);
                    }
                  }}
                  data-testid="radio-incentive-free-period"
                >
                  <CardContent className="p-4 flex items-start gap-3">
                    <div className={`mt-0.5 w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${config.free_period_unit !== 'percent' ? 'border-primary' : 'border-muted-foreground'}`}>
                      {config.free_period_unit !== 'percent' && <div className="w-2 h-2 rounded-full bg-primary" />}
                    </div>
                    <div>
                      <p className="font-medium">Free Period</p>
                      <p className="text-sm text-muted-foreground mt-1">Give new members a set number of days, weeks, or months free</p>
                    </div>
                  </CardContent>
                </Card>
                <Card
                  className={`cursor-pointer transition-colors ${config.free_period_unit === 'percent' ? 'border-primary ring-1 ring-primary' : ''}`}
                  onClick={() => {
                    if (!isEditable) return;
                    if (config.free_period_unit !== 'percent') {
                      handleConfigChange('free_period_unit', 'percent');
                      handleConfigChange('free_period_amount', 30);
                    }
                  }}
                  data-testid="radio-incentive-percentage"
                >
                  <CardContent className="p-4 flex items-start gap-3">
                    <div className={`mt-0.5 w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${config.free_period_unit === 'percent' ? 'border-primary' : 'border-muted-foreground'}`}>
                      {config.free_period_unit === 'percent' && <div className="w-2 h-2 rounded-full bg-primary" />}
                    </div>
                    <div>
                      <p className="font-medium">Percentage Discount</p>
                      <p className="text-sm text-muted-foreground mt-1">Give new members a percentage off for a full year, pro-rated if they join mid-year</p>
                    </div>
                  </CardContent>
                </Card>
              </div>

              {config.free_period_unit !== 'percent' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Duration</Label>
                    <div className="flex gap-2">
                      <Input
                        type="number"
                        min="1"
                        value={config.free_period_amount ?? ''}
                        onChange={(e) => {
                          const val = e.target.value === '' ? 1 : Math.max(1, parseInt(e.target.value) || 1);
                          handleConfigChange('free_period_amount', val);
                        }}
                        className="w-24"
                        disabled={!isEditable}
                        data-testid="input-free-period-amount"
                      />
                      <Select
                        value={config.free_period_unit || 'months'}
                        onValueChange={(v) => handleConfigChange('free_period_unit', v)}
                        disabled={!isEditable}
                      >
                        <SelectTrigger className="w-28" data-testid="select-free-period-unit">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {FREE_PERIOD_UNITS.map(u => (
                            <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <Label>Rollover Discount</Label>
                      <p className="text-sm text-muted-foreground mt-0.5">
                        If free period extends beyond the current year, apply remaining discount to the next full year
                      </p>
                    </div>
                    <Switch
                      checked={config.rollover_enabled}
                      onCheckedChange={(v) => handleConfigChange('rollover_enabled', v)}
                      disabled={!isEditable || config.start_mode === 'immediate'}
                      data-testid="switch-rollover"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Discount Percentage</Label>
                    <div className="flex items-center gap-2">
                      <Input
                        type="number"
                        min="1"
                        max="100"
                        value={config.free_period_amount ?? ''}
                        onChange={(e) => {
                          const val = e.target.value === '' ? 1 : Math.min(100, Math.max(1, parseInt(e.target.value) || 1));
                          handleConfigChange('free_period_amount', val);
                        }}
                        className="w-24"
                        disabled={!isEditable}
                        data-testid="input-incentive-discount-percent"
                      />
                      <Percent className="w-4 h-4 text-muted-foreground" />
                    </div>
                    <p className="text-sm text-muted-foreground">
                      This discount covers a full year. If the member joins mid-year, only the proportional amount is applied in year 1 and the remainder rolls into year 2.
                    </p>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <Label>Rollover Discount</Label>
                      <p className="text-sm text-muted-foreground mt-0.5">
                        If joining mid-year, carry the unused portion of the discount into the next year
                      </p>
                    </div>
                    <Switch
                      checked={config.rollover_enabled}
                      onCheckedChange={(v) => handleConfigChange('rollover_enabled', v)}
                      disabled={!isEditable || config.start_mode === 'immediate'}
                      data-testid="switch-rollover-percent"
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="border-t pt-4">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-medium">Discount Rules</h3>
              <p className="text-sm text-muted-foreground mt-0.5">Apply discounts based on {config.structure_scope_type === 'member' ? 'member' : 'organisation'} custom field values</p>
            </div>
            {isEditable && (
              <Button size="sm" onClick={addDiscount} data-testid="button-add-discount">
                <Plus className="w-4 h-4 mr-1" />
                Add Discount
              </Button>
            )}
          </div>

          {discounts.length === 0 ? (
            <div className="text-center py-6 text-muted-foreground" data-testid="text-no-discounts">
              <Tag className="w-8 h-8 mx-auto mb-2 opacity-50" />
              <p className="text-sm">No discounts defined yet</p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="hidden md:grid md:grid-cols-[1fr_1fr_110px_1fr_120px_120px_40px] gap-2 text-sm font-medium text-muted-foreground px-2">
                <span>Label</span>
                <span>Custom Field</span>
                <span>Condition</span>
                <span>Match Value</span>
                <span>Type</span>
                <span>Value</span>
                <span></span>
              </div>
              {discounts.map((discount, index) => {
                const selectedField = discountFields.find(f => f.id === discount.field_id);
                const fieldOptions = selectedField?.options
                  ? (Array.isArray(selectedField.options)
                    ? selectedField.options
                    : (() => { try { return JSON.parse(selectedField.options); } catch { return []; } })())
                  : [];
                const isDropdown = ['select', 'dropdown', 'radio', 'checkbox', 'picklist', 'multiselect'].includes(selectedField?.field_type?.toLowerCase()) && fieldOptions.length > 0;
                const countryOptions = getCountryOptionsForField(selectedField);
                const isCountryField = countryOptions !== null;
                return (
                  <div
                    key={discount.id || index}
                    className="grid grid-cols-1 md:grid-cols-[1fr_1fr_110px_1fr_120px_120px_40px] gap-2 items-center p-2 rounded-md border"
                    data-testid={`row-discount-${index}`}
                  >
                    <Input
                      value={discount.label || ''}
                      onChange={(e) => updateDiscount(index, 'label', e.target.value)}
                      placeholder="e.g. London Discount"
                      disabled={!isEditable}
                      data-testid={`input-discount-label-${index}`}
                    />
                    <Select
                      value={discount.field_id || ''}
                      onValueChange={(value) => {
                        const field = discountFields.find(f => f.id === value);
                        updateDiscount(index, 'field_id', value);
                        updateDiscount(index, 'field_label', field?.label || field?.name || '');
                        updateDiscount(index, 'match_value', '');
                      }}
                      disabled={!isEditable}
                    >
                      <SelectTrigger data-testid={`select-discount-field-${index}`}>
                        <SelectValue placeholder="Select field" />
                      </SelectTrigger>
                      <SelectContent>
                        {discountFields.map(f => (
                          <SelectItem key={f.id} value={f.id}>
                            {f.label || f.name}
                          </SelectItem>
                        ))}
                        {discountFields.length === 0 && (
                          <SelectItem value="__none" disabled>No custom fields found</SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                    <Select
                      value={discount.match_condition || 'equals'}
                      onValueChange={(value) => updateDiscount(index, 'match_condition', value)}
                      disabled={!isEditable}
                    >
                      <SelectTrigger data-testid={`select-discount-condition-${index}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="equals">equals</SelectItem>
                        <SelectItem value="not_equals">not equal</SelectItem>
                      </SelectContent>
                    </Select>
                    {isCountryField ? (
                      <CountryMultiSelect
                        value={discount.match_value}
                        onChange={(val) => updateDiscount(index, 'match_value', val)}
                        countries={countryOptions}
                        disabled={!isEditable}
                        testId={`select-discount-match-countries-${index}`}
                      />
                    ) : isDropdown ? (
                      <Select
                        value={discount.match_value || ''}
                        onValueChange={(value) => updateDiscount(index, 'match_value', value)}
                        disabled={!isEditable}
                      >
                        <SelectTrigger data-testid={`select-discount-match-${index}`}>
                          <SelectValue placeholder="Select value" />
                        </SelectTrigger>
                        <SelectContent>
                          {fieldOptions.map((opt, oi) => {
                            const optValue = typeof opt === 'string' ? opt : (opt.value || opt.label || '');
                            const optLabel = typeof opt === 'string' ? opt : (opt.label || opt.value || '');
                            return (
                              <SelectItem key={oi} value={optValue}>{optLabel}</SelectItem>
                            );
                          })}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input
                        value={discount.match_value || ''}
                        onChange={(e) => updateDiscount(index, 'match_value', e.target.value)}
                        placeholder="Value to match"
                        disabled={!isEditable}
                        data-testid={`input-discount-match-${index}`}
                      />
                    )}
                    <Select
                      value={discount.discount_type || 'percentage'}
                      onValueChange={(value) => updateDiscount(index, 'discount_type', value)}
                      disabled={!isEditable}
                    >
                      <SelectTrigger data-testid={`select-discount-type-${index}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="percentage">Percentage</SelectItem>
                        <SelectItem value="fixed">Fixed ({currencySymbol})</SelectItem>
                      </SelectContent>
                    </Select>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">
                        {discount.discount_type === 'percentage' ? '%' : currencySymbol}
                      </span>
                      <Input
                        type="number"
                        value={discount.discount_value || ''}
                        onChange={(e) => updateDiscount(index, 'discount_value', e.target.value)}
                        placeholder="0"
                        className="pl-7"
                        step="0.01"
                        disabled={!isEditable}
                        data-testid={`input-discount-value-${index}`}
                      />
                    </div>
                    {isEditable ? (
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => removeDiscount(index)}
                        className="text-destructive"
                        data-testid={`button-remove-discount-${index}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    ) : (
                      <div />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="border-t pt-4 mt-4">
          <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
            <div>
              <h3 className="text-sm font-medium">VAT Override Rules</h3>
              <p className="text-sm text-muted-foreground mt-0.5">Override the default tier VAT rate based on {config.structure_scope_type === 'member' ? 'member' : 'organisation'} custom field values (e.g. country)</p>
            </div>
            {isEditable && (
              <Button size="sm" onClick={addVatOverride} data-testid="button-add-vat-override">
                <Plus className="w-4 h-4 mr-1" />
                Add VAT Override
              </Button>
            )}
          </div>

          {vatOverrides.length === 0 ? (
            <div className="text-center py-6 text-muted-foreground" data-testid="text-no-vat-overrides">
              <Percent className="w-8 h-8 mx-auto mb-2 opacity-50" />
              <p className="text-sm">No VAT overrides defined yet</p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="hidden md:grid md:grid-cols-[1fr_1fr_110px_1fr_1fr_40px] gap-2 text-sm font-medium text-muted-foreground px-2">
                <span>Label</span>
                <span>Custom Field</span>
                <span>Condition</span>
                <span>Match Value</span>
                <span>VAT Rate</span>
                <span></span>
              </div>
              {vatOverrides.map((override, index) => {
                const selectedField = discountFields.find(f => f.id === override.field_id);
                const fieldOptions = selectedField?.options
                  ? (Array.isArray(selectedField.options)
                    ? selectedField.options
                    : (() => { try { return JSON.parse(selectedField.options); } catch { return []; } })())
                  : [];
                const isDropdown = ['select', 'dropdown', 'radio', 'checkbox', 'picklist', 'multiselect'].includes(selectedField?.field_type?.toLowerCase()) && fieldOptions.length > 0;
                const countryOptions = getCountryOptionsForField(selectedField);
                const isCountryField = countryOptions !== null;
                const parsedVat = override.vat_rate ? (() => { try { return JSON.parse(override.vat_rate); } catch { return null; } })() : null;
                const vatSelectValue = parsedVat?.taxType || '';
                return (
                  <div
                    key={override.id || index}
                    className="grid grid-cols-1 md:grid-cols-[1fr_1fr_110px_1fr_1fr_40px] gap-2 items-center p-2 rounded-md border"
                    data-testid={`row-vat-override-${index}`}
                  >
                    <Input
                      value={override.label || ''}
                      onChange={(e) => updateVatOverride(index, 'label', e.target.value)}
                      placeholder="e.g. Ireland VAT"
                      disabled={!isEditable}
                      data-testid={`input-vat-override-label-${index}`}
                    />
                    <Select
                      value={override.field_id || ''}
                      onValueChange={(value) => {
                        const field = discountFields.find(f => f.id === value);
                        updateVatOverride(index, 'field_id', value);
                        updateVatOverride(index, 'field_label', field?.label || field?.name || '');
                        updateVatOverride(index, 'match_value', '');
                      }}
                      disabled={!isEditable}
                    >
                      <SelectTrigger data-testid={`select-vat-override-field-${index}`}>
                        <SelectValue placeholder="Select field" />
                      </SelectTrigger>
                      <SelectContent>
                        {discountFields.map(f => (
                          <SelectItem key={f.id} value={f.id}>
                            {f.label || f.name}
                          </SelectItem>
                        ))}
                        {discountFields.length === 0 && (
                          <SelectItem value="__none" disabled>No custom fields found</SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                    <Select
                      value={override.match_condition || 'equals'}
                      onValueChange={(value) => updateVatOverride(index, 'match_condition', value)}
                      disabled={!isEditable}
                    >
                      <SelectTrigger data-testid={`select-vat-override-condition-${index}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="equals">equals</SelectItem>
                        <SelectItem value="not_equals">not equal</SelectItem>
                      </SelectContent>
                    </Select>
                    {isCountryField ? (
                      <CountryMultiSelect
                        value={override.match_value}
                        onChange={(val) => updateVatOverride(index, 'match_value', val)}
                        countries={countryOptions}
                        disabled={!isEditable}
                        testId={`select-vat-override-match-countries-${index}`}
                      />
                    ) : isDropdown ? (
                      <Select
                        value={override.match_value || ''}
                        onValueChange={(value) => updateVatOverride(index, 'match_value', value)}
                        disabled={!isEditable}
                      >
                        <SelectTrigger data-testid={`select-vat-override-match-${index}`}>
                          <SelectValue placeholder="Select value" />
                        </SelectTrigger>
                        <SelectContent>
                          {fieldOptions.map((opt, oi) => {
                            const optValue = typeof opt === 'string' ? opt : (opt.value || opt.label || '');
                            const optLabel = typeof opt === 'string' ? opt : (opt.label || opt.value || '');
                            return (
                              <SelectItem key={oi} value={optValue}>{optLabel}</SelectItem>
                            );
                          })}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input
                        value={override.match_value || ''}
                        onChange={(e) => updateVatOverride(index, 'match_value', e.target.value)}
                        placeholder="Value to match"
                        disabled={!isEditable}
                        data-testid={`input-vat-override-match-${index}`}
                      />
                    )}
                    <Select
                      value={vatSelectValue}
                      onValueChange={(value) => {
                        if (value === '__none') {
                          updateVatOverride(index, 'vat_rate', null);
                        } else {
                          const selectedRate = availableVatRates.find(r => r.taxType === value);
                          if (selectedRate) {
                            updateVatOverride(index, 'vat_rate', JSON.stringify({ taxType: selectedRate.taxType, name: selectedRate.name }));
                          }
                        }
                      }}
                      disabled={!isEditable}
                    >
                      <SelectTrigger data-testid={`select-vat-override-rate-${index}`}>
                        <SelectValue placeholder="Select VAT rate" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none" disabled>Not configured — select an accounting tax rate</SelectItem>
                        {availableVatRates.map(rate => (
                          <SelectItem key={rate.taxType} value={rate.taxType}>
                            {rate.name} ({rate.effectiveRate}%)
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {isEditable ? (
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => removeVatOverride(index)}
                        className="text-destructive"
                        data-testid={`button-remove-vat-override-${index}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    ) : (
                      <div />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );

  const renderStep5 = () => (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Pricing</CardTitle>
        <p className="text-sm text-muted-foreground">
          {config.pricing_model === 'tiered' ? 'Set currency, billing period, and define tier pricing bands' : 'Set currency, billing period, and the flat membership cost'}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label>Currency</Label>
            <Select
              value={config.currency}
              onValueChange={(v) => handleConfigChange('currency', v)}
              disabled={!isEditable}
            >
              <SelectTrigger data-testid="select-currency">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CURRENCIES.map(c => (
                  <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Billing Period</Label>
            <Select
              value={config.billing_period}
              onValueChange={(v) => handleConfigChange('billing_period', v)}
              disabled={!isEditable}
            >
              <SelectTrigger data-testid="select-billing-period">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BILLING_PERIODS.map(p => (
                  <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {tierData?.accountingProvider === 'xero' && (
          <div className="space-y-2 mt-4">
            <Label htmlFor="membership-xero-project-code">Xero project code (optional)</Label>
            <Input
              id="membership-xero-project-code"
              value={config.xero_project_code || ''}
              onChange={(e) => handleConfigChange('xero_project_code', e.target.value)}
              disabled={!isEditable}
              className="max-w-xs"
              data-testid="input-xero-project-code"
            />
            <p className="text-sm text-muted-foreground">
              Use an existing option in Xero’s Projects tracking category, for example MEMBERSHIPS.
              This applies only to the membership fee line and does not replace the purchase order reference.
            </p>
          </div>
        )}
        {config.pricing_model === 'flat' ? (
          <div className="space-y-2 mt-4">
            <Label>Flat Membership Cost</Label>
            <div className="relative max-w-xs">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">{currencySymbol}</span>
              <Input
                type="number"
                min="0"
                value={config.flat_cost ?? ''}
                onChange={(e) => handleConfigChange('flat_cost', e.target.value === '' ? null : e.target.value)}
                placeholder="0.00"
                className="pl-7"
                step="0.01"
                disabled={!isEditable}
                data-testid="input-flat-cost"
              />
            </div>
            <p className="text-sm text-muted-foreground">The {periodLabel.toLowerCase()} fee charged to all {isMemberScoped ? 'members' : 'organisations'}</p>
            {(
              <div className="space-y-1 mt-3">
                <Label>VAT Rate</Label>
                <div className="max-w-xs">
                  <Select
                    value={(() => {
                      if (!config.flat_vat_rate) return '__none';
                      try {
                        const parsed = JSON.parse(config.flat_vat_rate);
                        return parsed.taxType || '__none';
                      } catch {
                        return config.flat_vat_rate || '__none';
                      }
                    })()}
                    onValueChange={(value) => {
                      if (value === '__none') {
                        handleConfigChange('flat_vat_rate', null);
                      } else {
                        const selectedRate = availableVatRates.find(r => r.taxType === value);
                        if (selectedRate) {
                          handleConfigChange('flat_vat_rate', JSON.stringify({ taxType: selectedRate.taxType, name: selectedRate.name }));
                        }
                      }
                    }}
                    disabled={!isEditable}
                  >
                    <SelectTrigger data-testid="select-flat-vat-rate">
                      <SelectValue placeholder="Select an accounting tax rate" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none" disabled>Not configured — select an accounting tax rate</SelectItem>
                      {availableVatRates.map(rate => (
                        <SelectItem key={rate.taxType} value={rate.taxType}>
                          {rate.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <p className="text-sm text-muted-foreground">
                  Select a synced accounting tax rate, including for zero-rated or exempt membership.
                  {!config.flat_vat_rate && ' No accounting tax rate is configured; review this before invoicing.'}
                  {availableVatRates.length === 0 && ' Sync tax rates from your accounting package in Workspace settings (Admin > Settings).'}
                </p>
              </div>
            )}
            <div className="space-y-1 mt-3">
              <Label>Nominal code</Label>
              <div className="max-w-xs">
                <Input
                  value={config.nominal_code || ''}
                  onChange={(e) => handleConfigChange('nominal_code', e.target.value)}
                  placeholder={globalNominalCode || 'e.g. 200'}
                  disabled={!isEditable}
                  data-testid="input-flat-nominal-code"
                />
              </div>
              <p className="text-sm text-muted-foreground">
                Overrides the account/nominal code on membership invoice lines.
                {globalNominalCode ? ` Leave blank to use the global setting (${globalNominalCode}).` : ' Leave blank to use the global membership nominal setting.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="mt-4">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-medium">Tier Bands</h3>
              {isEditable && (
                <Button size="sm" onClick={addBand} data-testid="button-add-band">
                  <Plus className="w-4 h-4 mr-1" />
                  Add Tier
                </Button>
              )}
            </div>
            {bands.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground" data-testid="text-no-bands">
                <Layers className="w-10 h-10 mx-auto mb-2 opacity-50" />
                <p>No tiers defined yet</p>
                <p className="text-sm mt-1">Add tier bands to define your membership pricing structure</p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className={`hidden md:grid ${bandGridClass} gap-2 text-sm font-medium text-muted-foreground px-2`}>
                  <span>Label</span>
                  {isTextBasisField ? (
                    <span>Match Value</span>
                  ) : (
                    <>
                      <span>Min Value</span>
                      <span>Max Value</span>
                    </>
                  )}
                  <span>{periodLabel} Cost ({currencySymbol})</span>
                  {showDdBandColumn && <span>DD Monthly ({currencySymbol})</span>}
                  <span>VAT Rate / Nominal</span>
                  <span></span>
                </div>
                {bands.map((band, index) => {
                  const parsedVat = band.vat_rate ? (() => { try { return JSON.parse(band.vat_rate); } catch { return null; } })() : null;
                  const vatSelectValue = parsedVat?.taxType || '';
                  return (
                    <div
                      key={band.id || index}
                      className={`grid grid-cols-1 ${bandGridClass} gap-2 items-center p-2 rounded-md border`}
                      data-testid={`row-band-${index}`}
                    >
                      <Input
                        value={band.label || ''}
                        onChange={(e) => updateBand(index, 'label', e.target.value)}
                        placeholder="e.g. Small School"
                        disabled={!isEditable}
                        data-testid={`input-band-label-${index}`}
                      />
                      {isTextBasisField ? (
                        basisFieldOptions.length > 0 ? (
                          <Select
                            value={band.match_value || ''}
                            onValueChange={(value) => updateBand(index, 'match_value', value)}
                            disabled={!isEditable}
                          >
                            <SelectTrigger data-testid={`select-band-match-${index}`}>
                              <SelectValue placeholder="Select value" />
                            </SelectTrigger>
                            <SelectContent>
                              {basisFieldOptions.map((opt, oi) => (
                                <SelectItem key={oi} value={opt.value}>{opt.label}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          <Input
                            value={band.match_value || ''}
                            onChange={(e) => updateBand(index, 'match_value', e.target.value)}
                            placeholder="Value to match"
                            disabled={!isEditable}
                            data-testid={`input-band-match-${index}`}
                          />
                        )
                      ) : (
                        <>
                          <Input
                            type="number"
                            value={band.min_value || ''}
                            onChange={(e) => updateBand(index, 'min_value', e.target.value)}
                            placeholder="0"
                            disabled={!isEditable}
                            data-testid={`input-band-min-${index}`}
                          />
                          <Input
                            type="number"
                            value={band.max_value || ''}
                            onChange={(e) => updateBand(index, 'max_value', e.target.value)}
                            placeholder="No limit"
                            disabled={!isEditable}
                            data-testid={`input-band-max-${index}`}
                          />
                        </>
                      )}
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">{currencySymbol}</span>
                        <Input
                          type="number"
                          value={band.annual_cost || ''}
                          onChange={(e) => updateBand(index, 'annual_cost', e.target.value)}
                          placeholder="0.00"
                          className="pl-7"
                          step="0.01"
                          disabled={!isEditable}
                          data-testid={`input-band-cost-${index}`}
                        />
                      </div>
                      {showDdBandColumn && (
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">{currencySymbol}</span>
                          <Input
                            type="number"
                            value={band.dd_monthly_amount || ''}
                            onChange={(e) => updateBand(index, 'dd_monthly_amount', e.target.value)}
                            placeholder="0.00"
                            className="pl-7"
                            step="0.01"
                            disabled={!isEditable}
                            data-testid={`input-band-dd-monthly-${index}`}
                          />
                        </div>
                      )}
                      <div className="space-y-1">
                        <Select
                          value={vatSelectValue}
                          onValueChange={(value) => {
                            if (value === '__none') {
                              updateBand(index, 'vat_rate', null);
                            } else {
                              const selectedRate = availableVatRates.find(r => r.taxType === value);
                              if (selectedRate) {
                                updateBand(index, 'vat_rate', JSON.stringify({ taxType: selectedRate.taxType, name: selectedRate.name }));
                              }
                            }
                          }}
                          disabled={!isEditable}
                        >
                          <SelectTrigger data-testid={`select-band-vat-${index}`}>
                            <SelectValue placeholder="Select an accounting tax rate" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__none" disabled>Not configured — select an accounting tax rate</SelectItem>
                            {availableVatRates.map(rate => (
                              <SelectItem key={rate.taxType} value={rate.taxType}>
                                {rate.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Input
                          value={band.nominal_code || ''}
                          onChange={(e) => updateBand(index, 'nominal_code', e.target.value)}
                          placeholder={globalNominalCode ? `Nominal: ${globalNominalCode}` : 'Nominal code'}
                          disabled={!isEditable}
                          data-testid={`input-band-nominal-${index}`}
                        />
                      </div>
                      {isEditable ? (
                        <Button
                          size="icon"
                          variant="ghost"
                          onClick={() => removeBand(index)}
                          className="text-destructive"
                          data-testid={`button-remove-band-${index}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      ) : (
                        <div />
                      )}
                    </div>
                  );
                })}
                {bands.length > 0 && (
                  <div className="mt-2 p-3 bg-muted/50 rounded-md">
                    <p className="text-sm text-muted-foreground">
                      {bands.length} tier{bands.length !== 1 ? 's' : ''} defined.
                      {isTextBasisField ? (
                        <span> Each tier maps to a single field value (matched case-insensitively).</span>
                      ) : (
                        bands.some(b => !b.max_value && b.max_value !== 0) && (
                          <span> Tiers without a max value will match any value above their minimum.</span>
                        )
                      )}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div className="border-t pt-4 mt-2 space-y-4">
          <h3 className="text-sm font-medium mb-3">Invoice Address</h3>
          <p className="text-sm text-muted-foreground">
            Choose the Member or Organisation address field to use when this structure’s address settings apply to invoices in your connected accounting system (Xero or QuickBooks).
          </p>
          <p className="text-sm text-muted-foreground">
            For membership payments made through a form using Stripe, the invoice uses the billing address collected by Stripe, not this field.
            You can leave this selector at its default if you only use that payment route.
          </p>
          <p className="text-sm text-muted-foreground">
            To also save Stripe address details to the Member or Organisation record, configure “Stripe billing address mappings” in the form’s payment field settings, save the mappings, then save the form.
            If you also use non-Stripe payment routes, select the appropriate address field here for those invoices.
          </p>
          <div className="space-y-2">
            <Label>Invoice Address Field</Label>
            <Select
              value={config.invoice_address_field || '__default'}
              onValueChange={(v) => handleConfigChange('invoice_address_field', v === '__default' ? null : v)}
              disabled={!isEditable}
            >
              <SelectTrigger data-testid="select-invoice-address-field">
                <SelectValue placeholder="Default" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__default">
                  {config.structure_scope_type === 'member' ? 'None (no address)' : 'Default (Organisation Invoicing Address)'}
                </SelectItem>
                {invoiceAddressFields.map(field => (
                  <SelectItem key={field.id} value={field.id} data-testid={`option-invoice-address-${field.name || field.id}`}>
                    {field.label || field.name}
                    {field.is_core && <span className="text-muted-foreground ml-1">(Core)</span>}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="space-y-2 pt-4 border-t">
          <Label>Fee-link Email Template</Label>
          <p className="text-xs text-muted-foreground">
            Template used for the "Pay by card / Submit PO" email sent when fees are issued.
            Leave unset to use the built-in default. Selected template must include the{' '}
            <code className="text-xs">{'{{payment_link}}'}</code> placeholder.
          </p>
          <Select
            value={config.fee_link_email_template_id || '__default'}
            onValueChange={(v) => {
              handleConfigChange('fee_link_email_template_id', v === '__default' ? null : v);
              if (fieldErrors.fee_link_email_template_id) {
                setFieldErrors((prev) => {
                  const { fee_link_email_template_id: _, ...rest } = prev;
                  return rest;
                });
              }
            }}
            disabled={!isEditable}
          >
            <SelectTrigger
              data-testid="select-fee-link-template"
              className={`max-w-md ${fieldErrors.fee_link_email_template_id ? 'border-destructive' : ''}`}
            >
              <SelectValue placeholder="Use built-in default" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__default">— Use built-in default —</SelectItem>
              {emailTemplates.map((tpl) => (
                <SelectItem key={tpl.id} value={tpl.id}>
                  {tpl.name || tpl.subject || tpl.id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {fieldErrors.fee_link_email_template_id && (
            <p
              className="text-xs text-destructive"
              data-testid="error-fee-link-template"
            >
              {fieldErrors.fee_link_email_template_id}
            </p>
          )}
          {emailTemplates.length === 0 && (
            <p className="text-xs text-muted-foreground">
              No email templates available. Create one in Email Templates first.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Available placeholders are documented under "Membership Fees" on the{' '}
            <a href="/EmailPlaceholders" className="underline" target="_blank" rel="noreferrer">Email Placeholders</a> reference page.
          </p>
        </div>
      </CardContent>
    </Card>
  );

  const renderSummarySection = (title, stepNumber, children) => (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{title}</h3>
        {isEditable && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setWizardStep(stepNumber)}
            className="text-xs text-muted-foreground"
          >
            Edit
          </Button>
        )}
      </div>
      <div className="text-sm space-y-1">{children}</div>
    </div>
  );

  const renderStep7 = () => (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <Bell className="w-5 h-5" />
          Renewal Reminders
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Configure email reminders sent before or after each renewal date. Each reminder fires once per renewal cycle for every {config.structure_scope_type === 'member' ? 'eligible member' : 'organisation'}.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <Alert data-testid="alert-renewal-reminder-payment-links">
          <Info className="h-4 w-4" />
          <AlertDescription className="space-y-2">
            <p>
              Add <code className="text-xs">{'{{payment_link}}'}</code> to a reminder template to include a personalised link for an eligible upfront, non-recurring renewal. Payment creates the successor term after the current term ends; it does not shorten the current membership.
            </p>
            <p>
              <strong>Renewal open days is a separate setting on the Period step.</strong>{' '}
              Set it to at least the reminder&apos;s “before renewal” offset if the link should be sent on that reminder date. A linked reminder that becomes due before the window opens is deferred until the opening date. Members managed by monthly card or Direct Debit, and successors already paid, are not sent a payment-link reminder.
            </p>
            <p>
              Templates without <code className="text-xs">{'{{payment_link}}'}</code> remain informational and keep their existing reminder behaviour. See{' '}
              <a href="/EmailPlaceholders" className="underline" target="_blank" rel="noreferrer">Email Placeholders</a> for the placeholder reference.
            </p>
          </AlertDescription>
        </Alert>
        {reminders.length === 0 ? (
          <div className="border border-dashed rounded-md p-6 text-center text-sm text-muted-foreground" data-testid="text-no-reminders">
            <Mail className="w-8 h-8 mx-auto mb-2 opacity-50" />
            <p>No reminders configured yet.</p>
            <p className="text-xs mt-1">Add a reminder to email members ahead of (or after) their renewal date.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {reminders.map((reminder, index) => {
              const selectedRoles = Array.isArray(reminder.recipient_role_ids) ? reminder.recipient_role_ids : [];
              return (
                <Card key={reminder.id || index} className="p-4 space-y-3" data-testid={`card-reminder-${index}`}>
                  <div className="flex items-start gap-2 flex-wrap">
                    <div className="flex-1 min-w-[160px] space-y-1">
                      <Label className="text-xs">Label (optional)</Label>
                      <Input
                        value={reminder.label || ''}
                        onChange={(e) => updateReminder(index, 'label', e.target.value)}
                        placeholder="e.g. 30-day renewal notice"
                        disabled={!isEditable}
                        data-testid={`input-reminder-label-${index}`}
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="flex items-center gap-2 pt-5">
                        <Switch
                          checked={reminder.is_active !== false}
                          onCheckedChange={(v) => updateReminder(index, 'is_active', v)}
                          disabled={!isEditable}
                          data-testid={`switch-reminder-active-${index}`}
                        />
                        <span className="text-xs text-muted-foreground">{reminder.is_active !== false ? 'Active' : 'Paused'}</span>
                      </div>
                      {isEditable && (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => removeReminder(index)}
                          className="mt-4"
                          data-testid={`button-remove-reminder-${index}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs">Offset</Label>
                      <Input
                        type="number"
                        min="0"
                        value={reminder.offset_value ?? ''}
                        onChange={(e) => updateReminder(index, 'offset_value', e.target.value)}
                        disabled={!isEditable}
                        data-testid={`input-reminder-offset-${index}`}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Unit</Label>
                      <Select
                        value={reminder.offset_unit || 'days'}
                        onValueChange={(v) => updateReminder(index, 'offset_unit', v)}
                        disabled={!isEditable}
                      >
                        <SelectTrigger data-testid={`select-reminder-unit-${index}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {REMINDER_OFFSET_UNITS.map(u => (
                            <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">When</Label>
                      <Select
                        value={reminder.direction || 'before'}
                        onValueChange={(v) => updateReminder(index, 'direction', v)}
                        disabled={!isEditable}
                      >
                        <SelectTrigger data-testid={`select-reminder-direction-${index}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {REMINDER_DIRECTIONS.map(d => (
                            <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Email Template</Label>
                    <Select
                      value={reminder.email_template_id || '__none'}
                      onValueChange={(v) => updateReminder(index, 'email_template_id', v === '__none' ? null : v)}
                      disabled={!isEditable}
                    >
                      <SelectTrigger data-testid={`select-reminder-template-${index}`}>
                        <SelectValue placeholder="Select an email template" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none">— Select template —</SelectItem>
                        {emailTemplates.map(tpl => (
                          <SelectItem key={tpl.id} value={tpl.id}>
                            {tpl.name || tpl.subject || tpl.id}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {emailTemplates.length === 0 && (
                      <p className="text-xs text-muted-foreground">No email templates available. Create one in Email Templates first.</p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Send to members with these roles</Label>
                    <div className="border rounded-md p-3 space-y-2 max-h-48 overflow-y-auto">
                      {invoiceRecipientRoles.length === 0 ? (
                        <p className="text-xs text-muted-foreground">No roles available</p>
                      ) : (
                        invoiceRecipientRoles.map(role => {
                          const isChecked = selectedRoles.includes(role.id);
                          return (
                            <div key={role.id} className="flex items-center gap-2">
                              <Checkbox
                                id={`reminder-${index}-role-${role.id}`}
                                checked={isChecked}
                                onCheckedChange={(checked) => toggleReminderRole(index, role.id, !!checked)}
                                disabled={!isEditable}
                                data-testid={`checkbox-reminder-${index}-role-${role.id}`}
                              />
                              <label htmlFor={`reminder-${index}-role-${role.id}`} className="text-sm cursor-pointer">
                                {role.name}
                              </label>
                            </div>
                          );
                        })
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {config.structure_scope_type === 'member'
                        ? 'Only members assigned one of the selected roles will receive this reminder.'
                        : 'Members within each organisation who have one of the selected roles will receive this reminder.'}
                    </p>
                  </div>
                </Card>
              );
            })}
          </div>
        )}

        {isEditable && (
          <Button
            variant="outline"
            onClick={addReminder}
            data-testid="button-add-reminder"
          >
            <Plus className="w-4 h-4 mr-2" />
            Add Reminder
          </Button>
        )}
      </CardContent>
    </Card>
  );

  const renderStep8 = () => (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Summary</CardTitle>
        <p className="text-sm text-muted-foreground">
          {isReadOnlyView ? 'Review this read-only configuration.' : 'Confirm the loaded structure before editing or saving.'}
        </p>
      </CardHeader>
      <CardContent className="space-y-6 divide-y">
        {renderSummarySection('Structure Scope', 1, (
          <>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Name</span>
              <span className="font-medium">{config.name || 'Untitled'}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Effective From</span>
              <span className="font-medium">{formatDate(config.effective_from) || 'Not set'}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Scope Type</span>
              <span className="font-medium">{config.structure_scope_type === 'member' ? 'Member Field' : 'Organisation Field'}</span>
            </div>
            {config.structure_field_id && (
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Scope</span>
                <span className="font-medium">
                  {selectedStructureField?.label || selectedStructureField?.name || 'Field'} = {config.structure_match_value || '(not set)'}
                </span>
              </div>
            )}
            {!config.structure_field_id && (
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Scope</span>
                <span className="text-muted-foreground">Applies to all {config.structure_scope_type === 'member' ? 'members' : 'organisations'}</span>
              </div>
            )}
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Invoice Description</span>
              <span className={config.invoice_description ? 'font-medium' : 'text-muted-foreground'}>
                {config.invoice_description || 'Default (Membership subscription for {year})'}
              </span>
            </div>
            {config.structure_scope_type !== 'member' && (() => {
              const rec = config.invoice_recipients || {};
              const roleIds = Array.isArray(rec.role_ids) ? rec.role_ids : [];
              const chips = [];
              if (rec.invoicing_email) chips.push({ key: 'inv', label: 'Invoicing email' });
              if (rec.primary_contact) chips.push({ key: 'pc', label: 'Primary contact' });
              roleIds.forEach((id) => {
                const role = invoiceRecipientRoles.find((r) => r.id === id);
                chips.push({ key: id, label: role?.name || id });
              });
              return (
                <div className="flex justify-between gap-2 flex-wrap">
                  <span className="text-muted-foreground">Invoice Recipients</span>
                  {chips.length === 0 ? (
                    <span className="text-warning">None selected</span>
                  ) : (
                    <div className="flex flex-wrap gap-1 justify-end">
                      {chips.map((c) => (
                        <Badge key={c.key} variant="secondary" className="text-xs">{c.label}</Badge>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}
          </>
        ))}

        <div className="pt-4">
          {renderSummarySection('Tier Model', 2, (
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Pricing Model</span>
              <span className="font-medium">
                {config.pricing_model === 'tiered'
                  ? `Tiered (based on ${selectedFieldLabel || 'field'})`
                  : 'Flat cost'}
              </span>
            </div>
          ))}
        </div>

        <div className="pt-4">
          {renderSummarySection('Period', 3, (
            <>
              <div className="flex justify-between gap-2" data-testid="summary-term-end-policy">
                <span className="text-muted-foreground">Term end policy</span>
                <span className="font-medium text-right">
                  {usesMemberDateTerm
                    ? `Member date field: ${selectedTermEndField?.label || selectedTermEndField?.name || config.term_end_field_id || 'No field selected'}`
                    : 'Standard schedule'}
                </span>
              </div>
              {usesMemberDateTerm && (
                <p className="text-sm text-muted-foreground">
                  The member's field date is the inclusive term end. Renewal is the following day; the configured grace period applies.
                  {termEndFieldsFailed ? ' Field labels could not be loaded; the saved field ID is shown above.' : ''}
                </p>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Start Mode</span>
                <span className="font-medium">
                  {config.start_mode === 'fixed_date' ? 'Fixed membership year' : 'Start immediately'}
                </span>
              </div>
              {config.start_mode === 'fixed_date' && (
                <>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Year Start</span>
                    <span className="font-medium">
                      {config.membership_start_day} {MONTHS.find(m => m.value === config.membership_start_month)?.label}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Pro-rata</span>
                    <span className="font-medium">{config.prorata_enabled ? 'Enabled' : 'Disabled'}</span>
                  </div>
                </>
              )}
              {isAnnualStructure && (
                <>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Renewal opens</span>
                    <span className="font-medium">{config.renewal_open_days || 0} day{config.renewal_open_days === 1 ? '' : 's'} before renewal (inclusive)</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Grace period</span>
                    <span className="font-medium">{config.renewal_grace_days || 0} day{config.renewal_grace_days === 1 ? '' : 's'} after renewal (inclusive)</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Disable login after grace</span>
                    <span className="font-medium">{config.renewal_disable_login ? 'Enabled' : 'Disabled'}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Role after grace</span>
                    <span className="font-medium">
                      {config.renewal_change_role
                        ? (invoiceRecipientRoles.find((role) => role.id === config.renewal_fallback_role_id)?.name || 'Fallback role unavailable')
                        : 'No change'}
                    </span>
                  </div>
                </>
              )}
            </>
          ))}
        </div>

        <div className="pt-4">
          {renderSummarySection('Discounts', 4, (
            <>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">New Member Incentive</span>
                <span className="font-medium">
                  {config.free_period_amount
                    ? config.free_period_unit === 'percent'
                      ? `${config.free_period_amount}% discount (pro-rated over year)`
                      : `${config.free_period_amount} ${config.free_period_unit || 'months'} free`
                    : 'None'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Rollover Discount</span>
                <span className="font-medium">{config.rollover_enabled ? 'Enabled' : 'Disabled'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Discount Rules</span>
                <span className="font-medium">{discounts.length} rule{discounts.length !== 1 ? 's' : ''}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">VAT Override Rules</span>
                <span className="font-medium">{vatOverrides.length} rule{vatOverrides.length !== 1 ? 's' : ''}</span>
              </div>
            </>
          ))}
        </div>

        <div className="pt-4">
          {renderSummarySection('Pricing', 5, (
            <>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Currency</span>
                <span className="font-medium">{CURRENCIES.find(c => c.value === config.currency)?.label || config.currency}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Billing Period</span>
                <span className="font-medium">{periodLabel}</span>
              </div>
              {config.pricing_model === 'tiered' ? (
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Tier Bands</span>
                  <span className="font-medium">{bands.length} band{bands.length !== 1 ? 's' : ''}</span>
                </div>
              ) : (
                <>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Flat Cost</span>
                    <span className="font-medium">{currencySymbol}{parseFloat(config.flat_cost || 0).toFixed(2)}</span>
                  </div>
                  {config.flat_vat_rate && (() => {
                    try {
                      const parsed = JSON.parse(config.flat_vat_rate);
                      return (
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground">VAT Rate</span>
                          <span className="font-medium">{parsed.name || parsed.taxType}</span>
                        </div>
                      );
                    } catch {
                      return null;
                    }
                  })()}
                </>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Invoice Address</span>
                <span className="font-medium">
                  {config.invoice_address_field
                    ? (invoiceAddressFields.find(field => field.id === config.invoice_address_field)?.label || 'Selected field')
                    : (config.structure_scope_type === 'member' ? 'None' : 'Default organisation address')}
                </span>
              </div>
            </>
          ))}
        </div>

        <div className="pt-4">
          {renderSummarySection('Payment', 6, (
            <>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Auto-approve fees</span>
                <span className="font-medium" data-testid="text-summary-auto-approve">{config.auto_approve_fees ? 'Enabled' : 'Disabled'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Online card payment</span>
                <span className="font-medium" data-testid="text-summary-online-card-payment">{config.online_card_payment ? 'Enabled' : 'Disabled'}</span>
              </div>
              {config.dd_enabled && (
                <div className="rounded-md border p-3 text-sm" data-testid="summary-dd-collection-policy">
                  <p className="font-medium">Direct Debit collection policy</p>
                  <p className="text-muted-foreground">{directDebitPolicyText({ collectionPolicy: { version: config.dd_policy_version, end_policy: config.dd_collection_end_policy, pricing_policy: config.dd_pricing_policy } })}</p>
                </div>
              )}
              {(config.dd_enabled || config.card_monthly_enabled) && (
                <>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">After recurring-payment grace</span>
                    <span className="font-medium">
                      {config.dd_arrears_policy === 'restrict'
                        ? 'Restrict portal features via role'
                        : ({
                            keep_active: 'Keep access active',
                            suspend: 'Suspend portal access',
                            manual_review: 'Keep access active and flag for review',
                            cancel_at_period_end: 'Flag cancellation at paid-period end',
                          }[config.dd_arrears_policy] || 'Keep access active and flag for review')}
                    </span>
                  </div>
                  {config.dd_arrears_policy === 'restrict' && (
                    <div className="flex justify-between gap-2">
                      <span className="text-muted-foreground">Recurring-payment fallback role</span>
                      <span className="font-medium">
                        {invoiceRecipientRoles.find((role) => role.id === config.dd_arrears_fallback_role_id)?.name
                          || 'Role required — configuration needs correction'}
                      </span>
                    </div>
                  )}
                </>
              )}
            </>
          ))}
        </div>

        <div className="pt-4">
          {renderSummarySection('Reminders', 7, (
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Renewal Reminders</span>
              <span className="font-medium" data-testid="text-summary-reminders">
                {reminders.length === 0
                  ? 'None'
                  : `${reminders.length} reminder${reminders.length === 1 ? '' : 's'} (${reminders.filter(r => r.is_active !== false).length} active)`}
              </span>
            </div>
          ))}
        </div>

        <div className="pt-4">
          {renderSummarySection('Fee-link Email', 5, (
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Template</span>
              <span className="font-medium" data-testid="text-summary-fee-link-template">
                {(() => {
                  if (!config.fee_link_email_template_id) return 'Built-in default';
                  const tpl = emailTemplates.find(t => t.id === config.fee_link_email_template_id);
                  return tpl ? (tpl.name || tpl.subject || tpl.id) : '(template not found)';
                })()}
              </span>
            </div>
          ))}
        </div>

        {isEditable && (
          <div className="pt-6">
            <Button
              onClick={handleSave}
              disabled={saveMutation.isPending}
              className="w-full"
              data-testid="button-wizard-save"
            >
              <Save className="w-4 h-4 mr-2" />
              {saveMutation.isPending ? 'Saving...' : isCreatingNew ? 'Create Structure' : 'Save Changes'}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );

  const renderWizardContent = () => {
    switch (wizardStep) {
      case 1: return renderStep1();
      case 2: return renderStep2();
      case 3: return renderStep3();
      case 4: return renderStep4();
      case 5: return renderStep5();
      case 6: return renderStep6();
      case 7: return renderStep7();
      case 8: return renderStep8();
      default: return null;
    }
  };

  const renderStructureNavItem = (item) => {
    const lifecycle = getTierLifecycle(item);
    const isSelected = !isCreatingNew && (viewingHistorical || selectedActiveConfigId) === item.id;
    const field = structureFields.find(candidate => candidate.id === item.structure_field_id);
    const scope = getTierScopeLabel(item, field?.label || field?.name);
    return (
      <div
        key={item.id}
        className={`w-[220px] shrink-0 rounded-lg border p-3 transition-colors lg:w-full ${isSelected ? 'border-blue-600 bg-blue-600 text-white shadow-sm' : 'border-slate-200 bg-white hover:border-blue-300 hover:bg-blue-50 dark:border-slate-700 dark:bg-slate-900'}`}
        data-testid={`structure-nav-${item.id}`}
      >
        <button
          type="button"
          className="w-full text-left"
          aria-current={isSelected ? 'page' : undefined}
          onClick={() => lifecycle === 'active' ? handleSwitchActiveConfig(item.id) : handleViewHistorical(item.id)}
        >
          <span className="flex items-start justify-between gap-2">
            <span className="font-semibold leading-tight">{item.name || 'Untitled structure'}</span>
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${isSelected ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>
              {TIER_LIFECYCLE[lifecycle].label}
            </span>
          </span>
          <span className={`mt-2 block text-xs ${isSelected ? 'text-blue-100' : 'text-muted-foreground'}`}>{scope}</span>
          <span className={`mt-1 block text-xs ${isSelected ? 'text-blue-100' : 'text-muted-foreground'}`}>{getTierEffectivePeriod(item, formatDate)}</span>
        </button>
        <Button
          type="button"
          size="sm"
          variant={isSelected ? 'secondary' : 'ghost'}
          className="mt-2 h-7 w-full text-xs"
          onClick={() => handleDuplicateHistorical(item.id)}
          data-testid={`button-duplicate-history-${item.id}`}
        >
          <Copy className="mr-1 h-3 w-3" />
          Duplicate
        </Button>
      </div>
    );
  };

  const renderStructureBrowserCard = (item) => {
    const lifecycle = getTierLifecycle(item);
    const field = structureFields.find(candidate => candidate.id === item.structure_field_id);
    const scope = getTierScopeLabel(item, field?.label || field?.name);
    return (
      <Card
        key={item.id}
        className="border-slate-200 transition-shadow hover:shadow-lg dark:border-slate-700"
        data-testid={`structure-card-${item.id}`}
      >
        <CardHeader className="pb-3">
          <div className="flex items-start justify-between gap-3">
            <CardTitle className="text-base leading-tight">{item.name || 'Untitled structure'}</CardTitle>
            <Badge variant={lifecycle === 'active' ? 'default' : 'secondary'}>
              {TIER_LIFECYCLE[lifecycle].label}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Scope</dt>
              <dd className="mt-0.5">{scope}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Effective period</dt>
              <dd className="mt-0.5">{getTierEffectivePeriod(item, formatDate)}</dd>
            </div>
          </dl>
          <div className="flex flex-col gap-2 border-t pt-4 sm:flex-row">
            <Button
              type="button"
              className="flex-1"
              variant={lifecycle === 'historical' ? 'outline' : 'default'}
              onClick={() => lifecycle === 'active' ? handleSwitchActiveConfig(item.id) : handleViewHistorical(item.id)}
              data-testid={`button-open-structure-${item.id}`}
            >
              {lifecycle === 'historical' ? 'View' : 'Configure'}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => handleDuplicateHistorical(item.id)}
              data-testid={`button-duplicate-history-${item.id}`}
            >
              <Copy className="mr-2 h-4 w-4" />
              Duplicate
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  };

  const renderStructureBrowserRow = (item) => {
    const lifecycle = getTierLifecycle(item);
    const field = structureFields.find(candidate => candidate.id === item.structure_field_id);
    const scope = getTierScopeLabel(item, field?.label || field?.name);
    return (
      <Card key={item.id} className="border-slate-200 dark:border-slate-700" data-testid={`structure-row-${item.id}`}>
        <CardContent className="flex flex-col gap-4 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{item.name || 'Untitled structure'}</span>
              <Badge variant={lifecycle === 'active' ? 'default' : 'secondary'}>
                {TIER_LIFECYCLE[lifecycle].label}
              </Badge>
            </div>
            <div className="grid gap-1 text-sm text-muted-foreground sm:grid-cols-2">
              <span><span className="font-medium text-foreground">Scope:</span> {scope}</span>
              <span><span className="font-medium text-foreground">Effective period:</span> {getTierEffectivePeriod(item, formatDate)}</span>
            </div>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row lg:flex-nowrap">
            <Button
              type="button"
              variant={lifecycle === 'historical' ? 'outline' : 'default'}
              onClick={() => lifecycle === 'active' ? handleSwitchActiveConfig(item.id) : handleViewHistorical(item.id)}
              data-testid={`button-open-structure-row-${item.id}`}
            >
              {lifecycle === 'historical' ? 'View' : 'Configure'}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => handleDuplicateHistorical(item.id)}
              data-testid={`button-duplicate-history-row-${item.id}`}
            >
              <Copy className="mr-2 h-4 w-4" />
              Duplicate
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="p-4 md:p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-page-title">
            <Layers className="w-6 h-6" />
            Membership Tier Structure
          </h1>
          <p className="text-muted-foreground mt-1">
            {pageMode === 'list'
              ? 'Create and manage membership tier structures'
              : isCreatingNew
              ? 'Creating a new tier structure'
              : isHistoricalView
                ? 'Viewing historical tier structure (read-only)'
                : 'Define pricing tiers based on organisation attributes'
            }
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {pageMode === 'editor' && (
            <Button variant="outline" onClick={handleBackToStructureList} data-testid="button-back-structures">
              <ChevronRight className="w-4 h-4 mr-1 rotate-180" />
              All Structures
            </Button>
          )}
          {pageMode === 'list' && (
            <Button variant="outline" onClick={handleCreateNew} data-testid="button-create-new" data-tour="tiers-new">
              <PlusCircle className="w-4 h-4 mr-2" />
              New Structure
            </Button>
          )}
          {pageMode === 'editor' && !isHistoricalView && (
            <Button
              variant="outline"
              onClick={() => {
                setShowPreview(!showPreview);
                if (!showPreview) refetchPreview();
              }}
              data-testid="button-toggle-preview"
            >
              <Building2 className="w-4 h-4 mr-2" />
              {showPreview ? 'Hide Preview' : 'Preview'}
            </Button>
          )}
        </div>
      </div>

      {pageMode === 'list' ? (
        <main data-testid="tier-structure-browser" data-tour="tiers-list">
          {loadingConfig ? (
            <div className="flex items-center justify-center rounded-xl border bg-card py-16" aria-live="polite">
              <div className="mr-3 h-6 w-6 animate-spin rounded-full border-b-2 border-primary" />
              <span className="text-sm text-muted-foreground">Loading tier structures…</span>
            </div>
          ) : historyItems.length === 0 ? (
            <Card>
              <CardContent className="text-center py-12">
                <Layers className="w-12 h-12 mx-auto mb-3 text-muted-foreground opacity-50" />
                <p className="text-lg font-medium mb-1">No tier structure configured</p>
                <p className="text-sm text-muted-foreground mb-4">Create your first membership tier structure to get started</p>
                <Button onClick={handleCreateNew} data-testid="button-create-first">
                  <PlusCircle className="w-4 h-4 mr-2" />
                  Create First Structure
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="relative min-w-0 flex-1">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input
                    type="search"
                    value={structureSearch}
                    onChange={event => setStructureSearch(event.target.value)}
                    placeholder="Search structures by name, lifecycle, scope, or effective period…"
                    aria-label="Search tier structures"
                    className="pl-9"
                    data-testid="input-search-structures"
                  />
                </div>
                <div className="flex items-center gap-1 self-stretch rounded-md border border-slate-200 p-1 sm:self-auto" role="group" aria-label="Structure view">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={`flex-1 toggle-elevate sm:flex-none ${structureViewMode === 'card' ? 'toggle-elevated' : ''}`}
                    onClick={() => setStructureViewMode('card')}
                    aria-pressed={structureViewMode === 'card'}
                    data-testid="button-structure-view-card"
                  >
                    <LayoutGrid className="mr-2 h-4 w-4" />
                    Cards
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={`flex-1 toggle-elevate sm:flex-none ${structureViewMode === 'list' ? 'toggle-elevated' : ''}`}
                    onClick={() => setStructureViewMode('list')}
                    aria-pressed={structureViewMode === 'list'}
                    data-testid="button-structure-view-list"
                  >
                    <List className="mr-2 h-4 w-4" />
                    List
                  </Button>
                </div>
              </div>
              {filteredStructures.length === 0 ? (
                <Card data-testid="structure-search-empty">
                  <CardContent className="py-12 text-center">
                    <Search className="mx-auto mb-3 h-10 w-10 text-muted-foreground opacity-50" />
                    <p className="text-lg font-medium">No matching structures</p>
                    <p className="mt-1 text-sm text-muted-foreground">Try a different name, lifecycle, scope, or effective period.</p>
                  </CardContent>
                </Card>
              ) : (
              <div className="space-y-8">
              {[
                ['active', 'Current'],
                ['scheduled', 'Scheduled'],
                ['historical', 'History'],
              ].map(([key, label]) => groupedStructures[key].length > 0 && (
                <section key={key} aria-labelledby={`structure-group-${key}`}>
                  <div className="mb-3 flex items-center gap-2">
                    <h2 id={`structure-group-${key}`} className="text-lg font-semibold">{label}</h2>
                    <Badge variant="secondary">{groupedStructures[key].length}</Badge>
                  </div>
                  <div className={structureViewMode === 'card' ? 'grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3' : 'space-y-3'}>
                    {groupedStructures[key].map(structureViewMode === 'card' ? renderStructureBrowserCard : renderStructureBrowserRow)}
                  </div>
                </section>
              ))}
              </div>
              )}
            </div>
          )}
        </main>
      ) : (
      <div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
        <nav aria-label="Tier structures" className="min-w-0">
          <h2 className="mb-2 text-sm font-semibold">Selected structure</h2>
          <div>
            {isCreatingNew && (
              <div className="rounded-lg border-2 border-dashed border-blue-500 bg-blue-50 p-3 text-blue-900 dark:bg-blue-950/30 dark:text-blue-100" data-testid="structure-nav-new">
                <p className="font-semibold">New structure</p>
                <p className="mt-1 text-xs">Unsaved configuration</p>
                <p className="mt-1 text-xs">{loadedEffectivePeriod}</p>
              </div>
            )}
            {!isCreatingNew && loadedHistoryItem && renderStructureNavItem(loadedHistoryItem)}
          </div>
        </nav>

        <main className="min-w-0 space-y-4">
          <div className={`rounded-xl border p-4 ${isHistoricalView ? 'bg-muted/50' : isCreatingNew ? 'border-blue-200 bg-blue-50/70 dark:border-blue-900 dark:bg-blue-950/30' : 'bg-card'}`} data-testid="loaded-configuration-context">
            <div className="flex flex-wrap items-center gap-2">
              {isHistoricalView ? <History className="h-5 w-5" /> : <CalendarDays className="h-5 w-5 text-blue-600" />}
              <h2 className="text-lg font-semibold">{loadedName}</h2>
              <Badge variant={isHistoricalView ? 'outline' : 'secondary'}>{loadedStatusLabel}</Badge>
              {isReadOnlyView && <Badge variant="outline">Read only</Badge>}
            </div>
            <div className="mt-2 grid gap-1 text-sm text-muted-foreground sm:grid-cols-2">
              <span><strong className="text-foreground">Scope:</strong> {loadedScopeLabel}</span>
              <span><strong className="text-foreground">Effective:</strong> {loadedEffectivePeriod}</span>
            </div>
            {isCreatingNew && (
              <p className="mt-3 text-xs text-blue-700 dark:text-blue-300">
                Set a future Effective From date to schedule this structure. A structure with the same scope will close the day before it starts.
              </p>
            )}
          </div>

        {isLoadingSelectedConfig ? (
          <div className="flex items-center justify-center rounded-xl border bg-card py-16" aria-live="polite" data-testid="loading-selected-structure">
            <div className="mr-3 h-6 w-6 animate-spin rounded-full border-b-2 border-primary" />
            <span className="text-sm text-muted-foreground">Loading selected structure…</span>
          </div>
        ) : (isCreatingNew || ((isEditable || isReadOnlyView) && tierData?.config)) && (
          <>
            <StepIndicator currentStep={wizardStep} onStepClick={handleStepClick} />
            {renderWizardContent()}
            {wizardStep < 8 && isEditable && (
              <div className="flex items-center justify-between gap-2 mt-6">
                <Button
                  variant="outline"
                  onClick={handleBack}
                  disabled={wizardStep === 1}
                  data-testid="button-wizard-back"
                >
                  <ChevronRight className="w-4 h-4 mr-1 rotate-180" />
                  Back
                </Button>
                <Button
                  onClick={handleNext}
                  data-testid="button-wizard-next"
                >
                  Next
                  <ChevronRight className="w-4 h-4 ml-1" />
                </Button>
              </div>
            )}
            {wizardStep > 1 && wizardStep < 8 && !isEditable && (
              <div className="flex items-center justify-between gap-2 mt-6">
                <Button
                  variant="outline"
                  onClick={handleBack}
                  data-testid="button-wizard-back"
                >
                  <ChevronRight className="w-4 h-4 mr-1 rotate-180" />
                  Back
                </Button>
                <Button
                  onClick={() => setWizardStep(prev => Math.min(prev + 1, 8))}
                  data-testid="button-wizard-next"
                >
                  Next
                  <ChevronRight className="w-4 h-4 ml-1" />
                </Button>
              </div>
            )}
          </>
        )}

        {!tierData?.config && !isCreatingNew && !loadingConfig && (
          <Card>
            <CardContent className="text-center py-12">
              <Layers className="w-12 h-12 mx-auto mb-3 text-muted-foreground opacity-50" />
              <p className="text-lg font-medium mb-1">No tier structure configured</p>
              <p className="text-sm text-muted-foreground mb-4">Create your first membership tier structure to get started</p>
              <Button onClick={handleCreateNew} data-testid="button-create-first">
                <PlusCircle className="w-4 h-4 mr-2" />
                Create First Structure
              </Button>
            </CardContent>
          </Card>
        )}

        {loadingConfig && (
          <div className="flex items-center justify-center py-12">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
          </div>
        )}
        </main>
      </div>
      )}

      {showPreview && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-lg">{isMemberScoped ? 'Member' : 'Organisation'} Preview</CardTitle>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={previewSearch}
                  onChange={(e) => setPreviewSearch(e.target.value)}
                  placeholder={isMemberScoped ? "Search members..." : "Search organisations..."}
                  className="pl-9 w-60"
                  data-testid="input-preview-search"
                />
              </div>
              <Button size="sm" variant="outline" onClick={handleExportCsv} disabled={!previewData} data-testid="button-export-csv">
                <Download className="w-4 h-4 mr-1" />
                CSV
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {loadingPreview ? (
              <div className="flex items-center justify-center py-8">
                <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary" />
              </div>
            ) : !previewData?.config ? (
              <div className="text-center py-8 text-muted-foreground" data-testid="text-save-first">
                <AlertCircle className="w-10 h-10 mx-auto mb-2 opacity-50" />
                <p>Save your tier configuration first to see a preview</p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
                  <div className="p-3 bg-muted/50 rounded-md" data-testid="card-total-orgs">
                    <p className="text-xs text-muted-foreground">Total {isMemberScoped ? 'Members' : 'Organisations'}</p>
                    <p className="text-xl font-bold">{(isMemberScoped ? previewData.summary?.totalMembers : previewData.summary?.totalOrgs) || 0}</p>
                  </div>
                  <div className="p-3 bg-muted/50 rounded-md" data-testid="card-mapped-orgs">
                    <p className="text-xs text-muted-foreground">Mapped to Tiers</p>
                    <p className="text-xl font-bold">{(isMemberScoped ? previewData.summary?.mappedMembers : previewData.summary?.mappedOrgs) || 0}</p>
                  </div>
                  <div className="p-3 bg-muted/50 rounded-md" data-testid="card-unmapped-orgs">
                    <p className="text-xs text-muted-foreground">Unmapped</p>
                    <p className="text-xl font-bold">{(isMemberScoped ? previewData.summary?.unmappedMembers : previewData.summary?.unmappedOrgs) || 0}</p>
                  </div>
                  <div className="p-3 bg-muted/50 rounded-md" data-testid="card-total-revenue">
                    <p className="text-xs text-muted-foreground">Total {periodLabel} Revenue</p>
                    <p className="text-xl font-bold">{currencySymbol}{(previewData.summary?.totalAnnualRevenue || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                  </div>
                </div>

                <div className="border rounded-md overflow-auto">
                  {(() => {
                    const previewIsFlat = previewData?.config?.pricing_model === 'flat';
                    const colCount = previewIsFlat ? 3 : 4;
                    return (
                      <table className="w-full text-sm" data-testid="table-preview">
                        <thead>
                          <tr className="border-b bg-muted/50">
                            <th className="text-left p-3 font-medium">{isMemberScoped ? 'Member' : 'Organisation'}</th>
                            {!previewIsFlat && (
                              <th className="text-left p-3 font-medium">{selectedFieldLabel || 'Value'}</th>
                            )}
                            <th className="text-left p-3 font-medium">Tier</th>
                            <th className="text-right p-3 font-medium">Cost ({currencySymbol})</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredPreviewOrgs.length === 0 ? (
                            <tr>
                              <td colSpan={colCount} className="p-6 text-center text-muted-foreground">
                                {isMemberScoped ? 'No members found' : 'No organisations found'}
                              </td>
                            </tr>
                          ) : (
                            filteredPreviewOrgs.map((org) => (
                              <tr key={org.id} className="border-b last:border-0" data-testid={`row-preview-${org.id}`}>
                                <td className="p-3">
                                  <span className="font-medium">{org.name}<SampleMark id={org.id} /></span>
                                  {org.status && org.status !== 'active' && (
                                    <Badge variant="outline" className="ml-2 text-xs">{org.status}</Badge>
                                  )}
                                </td>
                                {!previewIsFlat && (
                                  <td className="p-3">
                                    {org.fieldValue !== null && org.fieldValue !== undefined
                                      ? org.fieldValue.toLocaleString()
                                      : <span className="text-muted-foreground">N/A</span>
                                    }
                                  </td>
                                )}
                                <td className="p-3">
                                  {org.tierLabel
                                    ? <Badge variant="secondary">{org.tierLabel}</Badge>
                                    : <Badge variant="outline" className="text-muted-foreground">Unmapped</Badge>
                                  }
                                </td>
                                <td className="p-3 text-right">
                                  {org.annualCost != null
                                    ? <span className="font-medium">{currencySymbol}{org.annualCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                    : <span className="text-muted-foreground">-</span>
                                  }
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    );
                  })()}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

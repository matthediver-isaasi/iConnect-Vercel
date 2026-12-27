import SampleBadge from "@/components/common/SampleBadge";
import { useEffect, useState, useMemo, useRef, useCallback } from "react";
import { useFormPrefillLocked } from './FormPrefillBoundary';
import { useFormAmendmentUpload } from './FormAmendmentUploadContext';
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Loader2, Plus, X, Trash2, Check, ChevronsUpDown } from "lucide-react";
import CustomFieldFileUpload from "@/components/CustomFieldFileUpload";
import SignatureField from "@/components/forms/SignatureField";
import ScoreField from "@/components/forms/ScoreField";
import MembershipPaymentField from "@/components/forms/MembershipPaymentField";
import AddressLookupField from "@/components/forms/AddressLookupField";
import BundleSelectionField from "@/components/forms/BundleSelectionField";
import CartField from "@/components/forms/CartField";
import { resolveAddressManualOnly } from "../../../../shared/formAddressLookup.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/forms/formSelect";
import { publicClient } from "@/api/publicClient";
import { COUNTRIES } from "@/data/countries";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/forms/formPickerOverlay";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { cn } from "@/lib/utils";
import DOMPurify from 'dompurify';
import {
  isConfirmedEmptyRelationshipResult,
  normalizeRelationshipOptions,
  getSavedFormFieldValue,
  resolveSavedFormField,
  resolveFormRendererFieldValue,
  resolveRelationshipDropdownValues,
  resolveRelationshipSelectionPills,
  resolveRelationshipParentTransition,
  shouldClearFilteredOrganisationValue,
  isCustomObjectRowSource,
  isDistinctRowSource,
  rowSourceDependencyIds,
} from "@/lib/formRelationshipDropdown";
import {
  isSupportedDisplayNameCopySource,
  recordSelectionOptionScope,
} from "@/lib/formConditionalCopyMode";
import {
  intersectConditionalOptions,
  projectConditionalSourceValues,
  removeInvalidConditionalValue,
  resolveConditionalFilters,
} from "@/lib/formConditionalFilters";
import { labelSpreadsheetControls } from "@/lib/repeatableRowsLayout";
import { initializeCommunicationPreferenceDefaults } from "@/lib/formCommunicationPreferenceDefaults";
import {
  hasGroupInitialSelectionAnswer,
  resolveGroupInitialSelection,
  repeatableGroupInitialCellEntries,
} from "@/lib/formGroupInitialSelection";
import { filterFormCommunicationCategories } from "@/lib/formCommunicationCategoryEligibility";
import {
  FORM_NOT_LISTED_VALUE,
  FORM_NOT_LISTED_TEXT_MAX_LENGTH,
  FORM_NOT_LISTED_TEXT_KEY,
  applyExclusiveFormNotListedSelection,
  containsFormNotListedValue,
  formNotListedChoiceLabel,
  hasEnabledFormNotListedChoice,
  isFormNotListedValue,
  prependFormNotListedOption,
  resolveRawFormNotListedText,
  setRepeatableRowNotListedText,
  supportsFormNotListedChoice,
} from "../../../../shared/formNotListedChoice.js";
import {
  isRelationshipMultiSelect,
  normalizeRelationshipSelection,
  toggleRelationshipSelection,
} from "../../../../shared/formRelationshipSelection.js";
import {
  FORM_NO_RELATIONSHIP_VALUE,
  formNoRelationshipLabel,
} from "../../../../shared/formNoRelationshipChoice.js";
import {
  createRepeatableRowId,
  ensureRepeatableRowIds,
  isRepeatableUniqueOptionAvailable,
  isRepeatableRowField,
  isRepeatableValueEmpty,
  normalizeRepeatableRowField,
  reconcilePendingRepeatableRows,
  removeRepeatableExcludedSelection,
  repeatableSelectionContainsExcludedValue,
  resolveRepeatableExcludedValues,
  repeatableSiblingUniqueValues,
  repeatableUniqueValueKey,
  getRepeatableRowHiddenChildIds,
  REPEATABLE_ROW_LAYOUT_SPREADSHEET,
  validateRepeatableRows,
} from "../../../../shared/formRepeatableRows.js";
import * as repeatableRowSupport from "../../../../shared/formRepeatableRows.js";
import {
  repeatableAvailabilityState,
  resolveRepeatableFirstColumnVisibility,
} from "@/lib/repeatableRowsEmptyVisibility";
import {
  ensureFutureDateRowIds,
  futureDateError,
  tomorrowUtcDate,
} from "../../../../shared/formFutureDates.js";
import {
  repeatableDateError,
  repeatableDateHelp,
  repeatableDateLimits,
  repeatableDateSettings,
} from "../../../../shared/formRepeatableDates.js";

let organizationQueryInstanceSequence = 0;
let relationshipQueryInstanceSequence = 0;

const DATE_MONTHS = [
  ['01', 'January'], ['02', 'February'], ['03', 'March'], ['04', 'April'],
  ['05', 'May'], ['06', 'June'], ['07', 'July'], ['08', 'August'],
  ['09', 'September'], ['10', 'October'], ['11', 'November'], ['12', 'December'],
];

function splitRepeatableDateValue(value) {
  const raw = typeof value === 'string' ? value : '';
  // Keep incomplete answers as answers. In particular, choosing a month
  // before entering its year must not collapse "-02" back to an empty value.
  // This is also deliberately not a forgiving prefix parser: pasted text such
  // as "20xx26" must remain visible and be rejected by the shared validator.
  const match = /^([^-]*)(?:-([^-]*)(?:-([^-]*))?)?$/.exec(raw);
  const part = (candidate) => /^\d{1,2}$/.test(candidate || '')
    ? candidate.padStart(2, '0')
    : (candidate || '');
  return {
    year: match?.[1] || '',
    month: part(match?.[2]),
    day: part(match?.[3]),
  };
}

function composeRepeatableDateValue(precision, year, month, day) {
  if (precision === 'year') return year || '';
  if (!year) return month ? `-${month}` : '';
  if (!month) return year;
  if (precision === 'month') return `${year}-${month}`;
  if (!day) return `${year}-${month}`;
  return `${year}-${month}-${day}`;
}

function repeatableDateValueMatchesPrecision(value, precision) {
  if (typeof value !== 'string' || value === '') return true;
  if (precision === 'year') return /^\d{4}$/.test(value);
  if (precision === 'month') return /^\d{4}-\d{2}$/.test(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/**
 * Repeatable date answers deliberately use explicit controls for month/year.
 * Native month inputs are inconsistently exposed by screen readers and cannot
 * represent a partially-entered year, which is useful while correcting an
 * answer. Existing values are projected into the controls without being
 * rewritten until the respondent changes one of them.
 */
function RepeatableDateInput({
  field,
  value,
  onChange,
  disabled,
  dateElementId,
  validationError,
  now,
}) {
  const settings = repeatableDateSettings(field);
  const parts = splitRepeatableDateValue(value);
  const [yearDraft, setYearDraft] = useState(parts.year);
  const [monthDraft, setMonthDraft] = useState(parts.month);
  const lastValue = useRef(value);
  const [editingStoredValue, setEditingStoredValue] = useState(false);
  const [hasUserEdited, setHasUserEdited] = useState(false);
  const limits = repeatableDateLimits(field, { now });
  const help = repeatableDateHelp(field);
  const precision = settings.precision;

  useEffect(() => {
    if (value === lastValue.current) return;
    lastValue.current = value;
    const next = splitRepeatableDateValue(value);
    setYearDraft(next.year);
    setMonthDraft(next.month);
  }, [value]);

  const updateDate = (nextYear, nextMonth) => {
    const nextValue = composeRepeatableDateValue(
      precision,
      nextYear,
      nextMonth,
      parts.day,
    );
    onChange(nextValue);
  };

  const handleYearChange = (event) => {
    // Keep invalid pasted text visible. Sanitising it here can silently turn
    // an invalid answer into a different valid date.
    const nextYear = event.target.value;
    setYearDraft(nextYear);
    setHasUserEdited(true);
    setEditingStoredValue(true);
    lastValue.current = undefined;
    updateDate(nextYear, monthDraft);
  };

  const handleMonthChange = (event) => {
    const nextMonth = event.target.value;
    setMonthDraft(nextMonth);
    setHasUserEdited(true);
    setEditingStoredValue(true);
    lastValue.current = undefined;
    updateDate(yearDraft, nextMonth);
  };

  const handleDayChange = (event) => {
    setHasUserEdited(true);
    setEditingStoredValue(true);
    onChange(event.target.value);
  };

  const describedBy = [
    help ? `help-date-${dateElementId}` : null,
    validationError ? `error-date-${dateElementId}` : null,
  ].filter(Boolean).join(' ') || undefined;
  const yearLabel = `${field.label || 'Date'} Year`;
  const monthLabel = `${field.label || 'Date'} Month`;
  const monthOptionIsDisabled = (month) => {
    if (!/^\d{4}$/.test(yearDraft)) return false;
    const candidate = `${yearDraft}-${month}`;
    return Boolean(
      (limits.min && candidate < limits.min)
      || (limits.max && candidate > limits.max),
    );
  };
  const hasPrecisionMismatch = !hasUserEdited
    && !editingStoredValue
    && !repeatableDateValueMatchesPrecision(value, precision);

  if (hasPrecisionMismatch) {
    return (
      <div className="space-y-2" data-testid={`saved-date-${dateElementId}`}>
        <p className="text-sm text-slate-600">
          Saved answer: <code className="rounded bg-slate-100 px-1 py-0.5">{String(value)}</code>
        </p>
        {!disabled && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setEditingStoredValue(true)}
            aria-label={`Change saved ${field.label || 'date'}`}
            data-testid={`button-change-date-${dateElementId}`}
          >
            Change answer
          </Button>
        )}
        {validationError && (
          <p
            id={`error-date-${dateElementId}`}
            className="text-sm text-red-600"
            role="status"
            aria-live="polite"
            data-testid={`error-date-${dateElementId}`}
          >
            {validationError}
          </p>
        )}
      </div>
    );
  }

  if (precision === 'day') {
    return (
      <div className="space-y-1">
        <Input
          id={`input-date-${dateElementId}`}
          type="date"
          value={value || ''}
          min={limits.min || undefined}
          max={limits.max || undefined}
           onChange={handleDayChange}
          required={field.required}
          disabled={disabled}
          aria-label={field.label || 'Date'}
          aria-invalid={validationError ? 'true' : undefined}
          aria-describedby={describedBy}
          className={`${disabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''} ${validationError ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
          data-testid={`input-date-${dateElementId}`}
        />
        {help && <p id={`help-date-${dateElementId}`} className="text-xs text-slate-500">{help}</p>}
        {validationError && (
          <p
            id={`error-date-${dateElementId}`}
            className="text-sm text-red-600"
            role="status"
            aria-live="polite"
            data-testid={`error-date-${dateElementId}`}
          >
            {validationError}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-end gap-2">
        {precision !== 'year' && (
          <div className="min-w-[9rem] flex-1 space-y-1">
            <Label htmlFor={`input-date-month-${dateElementId}`} className="sr-only">{monthLabel}</Label>
            <select
              id={`input-date-month-${dateElementId}`}
              value={monthDraft}
              onChange={handleMonthChange}
              disabled={disabled}
              required={field.required}
              aria-label={monthLabel}
              aria-invalid={validationError ? 'true' : undefined}
              aria-describedby={describedBy}
              className={`flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm ${disabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''}`}
              data-testid={`input-date-month-${dateElementId}`}
            >
              <option value="">Month</option>
               {DATE_MONTHS.map(([month, label]) => (
                 <option
                   key={month}
                   value={month}
                   disabled={monthOptionIsDisabled(month)}
                 >
                   {label}
                 </option>
               ))}
            </select>
          </div>
        )}
        <div className="w-28 space-y-1">
          <Label htmlFor={`input-date-year-${dateElementId}`} className="sr-only">{yearLabel}</Label>
          <Input
            id={`input-date-year-${dateElementId}`}
            type="text"
            inputMode="numeric"
            value={yearDraft}
            onChange={handleYearChange}
            placeholder="YYYY"
            required={field.required}
            disabled={disabled}
            min={limits.min?.slice(0, 4) || undefined}
            max={limits.max?.slice(0, 4) || undefined}
            aria-label={yearLabel}
            aria-invalid={validationError ? 'true' : undefined}
            aria-describedby={describedBy}
            className={`${disabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''} ${validationError ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
            data-testid={`input-date-year-${dateElementId}`}
          />
        </div>
      </div>
      {help && <p id={`help-date-${dateElementId}`} className="text-xs text-slate-500">{help}</p>}
      {validationError && (
        <p
          id={`error-date-${dateElementId}`}
          className="text-sm text-red-600"
          role="status"
          aria-live="polite"
          data-testid={`error-date-${dateElementId}`}
        >
          {validationError}
        </p>
      )}
    </div>
  );
}

function SpreadsheetCell({ headingId, contextId, testId, children }) {
  const cellRef = useRef(null);
  useEffect(() => {
    labelSpreadsheetControls(cellRef.current, headingId, contextId);
  });
  return (
    <div
      ref={cellRef}
      className="min-w-0"
      role="group"
      aria-labelledby={headingId}
      data-testid={testId}
    >
      {children}
    </div>
  );
}

// Keep an empty repeatable container's option resolver mounted after the
// navigable projection removes it. This is deliberately visually hidden, not
// unmounted: dependency changes must be able to restore the container and its
// retained answers.
export function RepeatableAvailabilityProbe(props) {
  return (
    <div hidden aria-hidden="true" data-testid={`repeatable-empty-probe-${props.field?.id || 'field'}`}>
      <FormRenderer {...props} availabilityProbe />
    </div>
  );
}

function RepeatableRowsField({
  field,
  value,
  onChange,
  disabled: surfaceDisabled,
  locked = false,
  onValidityChange,
  memberInfo,
  organizationInfo,
  selectedOrgGuestAccess,
  formId,
  formSlug,
  formMemberRoleId,
  communicationMemberContext,
  communicationAccess,
  communicationEligibilityError,
  communicationEligibilityReady,
  groupInitialSelectionReady,
  prefillData,
  membershipFeeQuote,
  membershipPaymentMemberId,
  notListedDisplayLabel,
  rootAllFields,
  rootAllFormValues,
  onVisibilityChange,
  hiddenFieldIds = new Set(),
  parentHidden = false,
  availabilityProbe = false,
  currentSetOptionLabels = null,
  currentSetExistingBlankFieldsByRow = null,
}) {
  const disabled = surfaceDisabled || locked;
  const config = useMemo(() => normalizeRepeatableRowField(field), [field]);
  const firstChild = config.children[0] || null;
  const hideWhenFirstColumnEmpty = config.hide_when_first_column_empty === true;
  const firstColumnSupport = useMemo(() => {
    const resolver = repeatableRowSupport.repeatableEmptyAvailabilitySupport;
    if (typeof resolver !== 'function' || !firstChild) {
      return { supported: false, reason: 'unsupported' };
    }
    return resolver(field) || { supported: false, reason: 'unsupported' };
  }, [field, firstChild]);
  const [firstColumnAvailability, setFirstColumnAvailability] = useState({});
  const [childValidity, setChildValidity] = useState({});
  const [pendingFileUploads, setPendingFileUploads] = useState({});
  const lastReportedValidity = useRef();
  const initializedRows = useRef(false);
  const controlledRows = useMemo(() => (Array.isArray(value) ? value : []), [value]);
  const incomingRows = useMemo(() => ensureRepeatableRowIds(
    ensureFutureDateRowIds(controlledRows, field),
  ).map(row => Object.fromEntries([
    ['_row_id', row._row_id],
    ...config.children.flatMap(child => repeatableGroupInitialCellEntries(child, row) ?? [[
      child.id,
      row[child.id] ?? (Array.isArray(child.default_value) ? [...child.default_value] : (child.default_value ?? '')),
    ]]),
    ...(row[FORM_NOT_LISTED_TEXT_KEY] && typeof row[FORM_NOT_LISTED_TEXT_KEY] === 'object'
      ? [[FORM_NOT_LISTED_TEXT_KEY, row[FORM_NOT_LISTED_TEXT_KEY]]]
      : []),
  ])), [controlledRows, config.children, field]);
  const latestRows = useRef(incomingRows);
  const pendingRows = useRef(null);
  const reconciledRows = reconcilePendingRepeatableRows(incomingRows, pendingRows.current);
  const rows = reconciledRows.currentRows;
  latestRows.current = reconciledRows.currentRows;
  pendingRows.current = reconciledRows.pendingRows;
  // Visibility is a projection only. Keep `rows` as the raw, controlled
  // answer so a later source change can restore hidden answers verbatim.
  const rowHiddenChildIds = useMemo(() => rows.map(row => getRepeatableRowHiddenChildIds(
    field,
    row,
    {
      hiddenFieldIds,
      parentHidden: parentHidden || (
        hiddenFieldIds instanceof Set
          ? hiddenFieldIds.has(field.id)
          : Array.isArray(hiddenFieldIds) && hiddenFieldIds.includes(field.id)
      ),
    },
  )), [field, hiddenFieldIds, parentHidden, rows]);
  const repeatableParentHidden = parentHidden || (
    hiddenFieldIds instanceof Set
      ? hiddenFieldIds.has(field.id)
      : Array.isArray(hiddenFieldIds) && hiddenFieldIds.includes(field.id)
  );
  const uniquenessRows = useMemo(() => rows.map((row, rowIndex) => {
    const hidden = rowHiddenChildIds[rowIndex] || new Set();
    return Object.fromEntries(Object.entries(row).filter(([key]) => (
      key === '_row_id' || !hidden.has(String(key))
    )));
  }), [rowHiddenChildIds, rows]);
  const activeFirstColumnAvailability = useMemo(() => {
    const currentRowIds = new Set(rows.map(row => row?._row_id).filter(Boolean));
    return Object.fromEntries(
      Object.entries(firstColumnAvailability)
        .filter(([rowId]) => currentRowIds.has(rowId)),
    );
  }, [firstColumnAvailability, rows]);
  const firstColumnVisibility = useMemo(() => resolveRepeatableFirstColumnVisibility({
    enabled: hideWhenFirstColumnEmpty,
    support: firstColumnSupport,
    states: Object.values(activeFirstColumnAvailability),
  }), [
    activeFirstColumnAvailability,
    firstColumnSupport,
    hideWhenFirstColumnEmpty,
  ]);
  const probeHasAuthoritativeState = useRef(false);
  const targetInitialRows = Math.max(config.min_rows, 1);
  const createRow = () => Object.fromEntries([
    ['_row_id', createRepeatableRowId()],
    ...config.children.flatMap(child => repeatableGroupInitialCellEntries(child) ?? [[
      child.id,
      Array.isArray(child.default_value) ? [...child.default_value] : (child.default_value ?? ''),
    ]]),
  ]);

  useEffect(() => {
    if (surfaceDisabled) return;
    if (!initializedRows.current && controlledRows.length === 0) {
      initializedRows.current = true;
      onChange(Array.from(
        { length: targetInitialRows },
        createRow,
      ));
      return;
    }
    initializedRows.current = true;
    const needsCanonicalValue = incomingRows.length !== controlledRows.length || incomingRows.some((row, index) => (
      row._row_id !== controlledRows[index]?._row_id
      || config.children.some(child => Object.prototype.hasOwnProperty.call(row, child.id)
        && !Object.prototype.hasOwnProperty.call(controlledRows[index] || {}, child.id))
    ));
    // Child defaults can commit before this parent effect. Keep those pending
    // edits instead of emitting the pre-effect projection over them.
    if (needsCanonicalValue) onChange(latestRows.current);
  }, [controlledRows, incomingRows, targetInitialRows, config.children, onChange, surfaceDisabled]);

  const validation = useMemo(() => validateRepeatableRows(field, rows, {
      rootFields: rootAllFields || [],
      hiddenFieldIds,
      parentHidden: repeatableParentHidden,
      validateChild: ({ child, row }) => childValidity[row._row_id]?.[child.id] !== false,
      allowRequiredBlank: ({ child, row }) => currentSetExistingBlankFieldsByRow?.[row?._row_id]
        ?.includes(child.id) === true,
      isAllowedSpecialSelection: ({ child, value: selected }) => (
        (isFormNotListedValue(selected) && hasEnabledFormNotListedChoice(child))
        || (() => {
          const entries = currentSetOptionLabels?.[child.id]
            || currentSetOptionLabels?.[field.id]?.[child.id] || [];
          const options = Array.isArray(entries)
            ? entries
            : Object.entries(entries || {}).map(([id, label]) => ({ id, label }));
          return options.some(option => String(option?.id ?? option?.value ?? '') === String(selected));
        })()
      ),
    }), [field, hiddenFieldIds, repeatableParentHidden, rows, childValidity, rootAllFields, currentSetExistingBlankFieldsByRow, currentSetOptionLabels]);
  const hasVisiblePendingUpload = !repeatableParentHidden && rows.some((row, rowIndex) => (
    Object.keys(pendingFileUploads[row._row_id] || {}).some(childId => (
      !(rowHiddenChildIds[rowIndex] || new Set()).has(childId)
    ))
  ));
  const validForSubmission = validation.valid && !hasVisiblePendingUpload;
  const duplicateErrors = useMemo(() => {
    const byCell = new Map();
    validation.errors
      .filter(error => error.code === 'duplicate_child_value')
      .forEach(error => byCell.set(`${error.row}:${error.child_id}`, error.message));
    return byCell;
  }, [validation.errors]);

  useEffect(() => {
    if (lastReportedValidity.current !== validForSubmission) {
      lastReportedValidity.current = validForSubmission;
      onValidityChange?.(field.id, validForSubmission);
    }
  }, [field.id, validForSubmission, onValidityChange]);

  const commitRows = (update) => {
    const nextRows = update(latestRows.current);
    latestRows.current = nextRows;
    pendingRows.current = nextRows;
    onChange(nextRows);
  };
  const updateRow = (rowId, childId, nextValue, initialSelection = false) => {
    // An upload can finish after its row was removed. Never re-emit stale
    // answers (nor attach them to a newly added row at the same index).
    if (!latestRows.current.some(row => row._row_id === rowId)) return;
    const child = config.children.find(candidate => candidate.id === childId);
    if (initialSelection) {
      const currentRow = latestRows.current.find(row => row._row_id === rowId);
      if (hasGroupInitialSelectionAnswer(child, currentRow, currentRow?.[childId])) return;
      const siblingKeys = new Set(repeatableSiblingUniqueValues(latestRows.current, child, rowId)
        .map(item => repeatableUniqueValueKey(item, child)));
      // Two newly mounted rows can resolve the same cached options in one
      // effect flush. Recheck against committed pending rows, not render-time
      // siblings, so a unique column never receives duplicate defaults.
      if (!isRepeatableUniqueOptionAvailable(nextValue, undefined, child, siblingKeys)) return;
    }
    commitRows(currentRows => currentRows.map((row) => {
      if (row._row_id !== rowId) return row;
      const updated = { ...row, [childId]: nextValue };
      return supportsFormNotListedChoice(child) && !containsFormNotListedValue(nextValue)
        ? setRepeatableRowNotListedText(updated, childId, '')
        : updated;
    }));
  };
  const updateRowNotListedText = (rowId, childId, text) => {
    commitRows(currentRows => currentRows.map(current => (
      current._row_id === rowId
        ? setRepeatableRowNotListedText(current, childId, text)
        : current
    )));
  };
  const reportFirstColumnAvailability = useCallback((rowId, state) => {
    setFirstColumnAvailability(current => {
      const previous = current[rowId];
      if (
        previous?.status === state?.status
        && previous?.reason === state?.reason
        && previous?.optionCount === state?.optionCount
      ) return current;
      return { ...current, [rowId]: state };
    });
  }, []);
  useEffect(() => {
    if (
      availabilityProbe
      && firstColumnVisibility.status === 'pending'
      && !probeHasAuthoritativeState.current
    ) {
      return;
    }
    if (firstColumnVisibility.status !== 'pending') {
      probeHasAuthoritativeState.current = true;
    }
    onVisibilityChange?.(
      firstColumnVisibility.hidden,
      firstColumnVisibility.status,
    );
  }, [
    field.id,
    firstColumnVisibility.hidden,
    firstColumnVisibility.status,
    onVisibilityChange,
    availabilityProbe,
  ]);
  useEffect(() => {
    const currentRowIds = new Set(rows.map(row => row?._row_id).filter(Boolean));
    setFirstColumnAvailability(previous => {
      const next = Object.fromEntries(
        Object.entries(previous).filter(([rowId]) => currentRowIds.has(rowId)),
      );
      if (Object.keys(next).length === Object.keys(previous).length) return previous;
      return next;
    });
  }, [rows]);
  useEffect(() => {
    // A child may have reported an error immediately before becoming hidden.
    // Do not let that stale report keep the repeatable container invalid.
    setChildValidity(previous => {
      let changed = false;
      const next = Object.fromEntries(Object.entries(previous).map(([rowId, cells]) => {
        const rowIndex = rows.findIndex(row => row?._row_id === rowId);
        if (rowIndex < 0) {
          changed = true;
          return null;
        }
        const hidden = rowHiddenChildIds[rowIndex] || new Set();
        const visibleCells = Object.fromEntries(Object.entries(cells || {}).filter(
          ([childId]) => !hidden.has(childId),
        ));
        if (Object.keys(visibleCells).length !== Object.keys(cells || {}).length) changed = true;
        return [rowId, visibleCells];
      }).filter(Boolean));
      return changed ? next : previous;
    });
  }, [rowHiddenChildIds, rows]);
  useEffect(() => {
    setPendingFileUploads(previous => {
      let changed = false;
      const next = Object.fromEntries(Object.entries(previous).flatMap(([rowId, cells]) => {
        const rowIndex = rows.findIndex(row => row?._row_id === rowId);
        if (rowIndex < 0) {
          changed = true;
          return [];
        }
        const visible = Object.fromEntries(Object.entries(cells).filter(
          ([childId]) => !(rowHiddenChildIds[rowIndex] || new Set()).has(childId),
        ));
        if (Object.keys(visible).length !== Object.keys(cells).length) changed = true;
        if (!Object.keys(visible).length) {
          changed = true;
          return [];
        }
        return [[rowId, visible]];
      }));
      return changed ? next : previous;
    });
  }, [rowHiddenChildIds, rows]);
  const addRow = () => {
    if (latestRows.current.length >= config.max_rows) return;
    commitRows(currentRows => [...currentRows, createRow()]);
  };
  const removeRow = (rowId) => {
    if (latestRows.current.length <= config.min_rows) return;
    commitRows(currentRows => currentRows.filter(row => row._row_id !== rowId));
    setChildValidity(current => {
      const next = { ...current };
      delete next[rowId];
      return next;
    });
    setFirstColumnAvailability(current => {
      if (!(rowId in current)) return current;
      const next = { ...current };
      delete next[rowId];
      return next;
    });
  };

  if (config.children.length === 0) {
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500">
        No row fields have been configured.
      </div>
    );
  }

  const renderChild = (child, row, rowId, rowIndex, spreadsheet = false) => {
    const hiddenChildIds = rowHiddenChildIds[rowIndex] || new Set();
    const childHidden = hiddenChildIds.has(child.id);
    // Availability probes are mounted outside the visible form projection.
    // Keep the first-column resolver alive there even when the container (or
    // that child) is hidden, otherwise an empty-domain result cannot resolve
    // and the parent field can never be restored.
    const keepAvailabilityResolver = availabilityProbe
      && hideWhenFirstColumnEmpty
      && child.id === firstChild?.id;
    const childReportsValidity = !childHidden || !keepAvailabilityResolver;
    const siblingUniqueValues = repeatableSiblingUniqueValues(uniquenessRows, child, rowId);
    const formExcludedValues = resolveRepeatableExcludedValues(
      child,
      rootAllFields || [],
      rootAllFormValues || {},
      field,
    );
    if (childHidden && !spreadsheet && !keepAvailabilityResolver) return null;
    const content = childHidden && !keepAvailabilityResolver ? null : (
      <>
      {spreadsheet
        ? <span className="sr-only">{child.label || 'Untitled field'}{child.required ? ' (required)' : ''}</span>
        : (
          <>
            <Label>
              {child.label || 'Untitled field'}
              {child.required && <span className="ml-1 text-red-500">*</span>}
            </Label>
            {child.description && <p className="text-xs text-slate-500">{child.description}</p>}
          </>
        )}
      <FormRenderer
        field={{
          ...child,
          repeatable_container_field_id: field.id,
          repeatable_row_id: rowId,
        }}
        value={row[child.id]}
        onChange={nextValue => updateRow(rowId, child.id, nextValue)}
        onGroupInitialSelection={nextValue => updateRow(rowId, child.id, nextValue, true)}
        onFileUploadStateChange={child.type === 'file' ? uploading => setPendingFileUploads(current => {
          if (!latestRows.current.some(candidate => candidate._row_id === rowId)) return current;
          const cells = { ...(current[rowId] || {}) };
          if (uploading) cells[child.id] = true;
          else delete cells[child.id];
          return { ...current, [rowId]: cells };
        }) : undefined}
        onFormNotListedTextChange={text => updateRowNotListedText(rowId, child.id, text)}
        onValidityChange={childReportsValidity ? ((childId, valid) => setChildValidity(current => (
          !latestRows.current.some(candidate => candidate._row_id === rowId)
            || current[rowId]?.[childId] === valid
            ? current
            : { ...current, [rowId]: { ...(current[rowId] || {}), [childId]: valid } }
        ))) : undefined}
        memberInfo={memberInfo}
        organizationInfo={organizationInfo}
        selectedOrgGuestAccess={selectedOrgGuestAccess}
        disabled={child.type === 'organisation_group_dropdown' ? surfaceDisabled : disabled}
        inheritedFieldLock={child.type === 'organisation_group_dropdown' && locked}
        hideLabel
        formId={formId}
        formSlug={formSlug}
        formMemberRoleId={formMemberRoleId}
        communicationMemberContext={communicationMemberContext}
        communicationAccess={communicationAccess}
        communicationEligibilityError={communicationEligibilityError}
        communicationEligibilityReady={communicationEligibilityReady}
        groupInitialSelectionReady={groupInitialSelectionReady && !childHidden && !repeatableParentHidden && !availabilityProbe}
        allFormValues={row}
        allFields={config.children}
        rootAllFields={rootAllFields}
        rootAllFormValues={rootAllFormValues}
        prefillData={prefillData}
        currentSetOptionLabels={currentSetOptionLabels}
        currentSetExistingBlankFieldsByRow={currentSetExistingBlankFieldsByRow}
        membershipFeeQuote={membershipFeeQuote}
        membershipPaymentMemberId={membershipPaymentMemberId}
        notListedDisplayLabel={notListedDisplayLabel}
        repeatableSiblingUniqueValues={siblingUniqueValues}
        repeatableFormExcludedValues={formExcludedValues}
         preserveValueWhenUnavailable={
           hideWhenFirstColumnEmpty && child.id === firstChild?.id
         }
         onRepeatableAvailabilityChange={
           hideWhenFirstColumnEmpty && child.id === firstChild?.id
             ? state => reportFirstColumnAvailability(rowId, state)
             : undefined
         }
         repeatableAvailabilitySupport={
           hideWhenFirstColumnEmpty && child.id === firstChild?.id
             ? firstColumnSupport
             : null
         }
      />
      {duplicateErrors.has(`${rowIndex}:${child.id}`) && (
        <p
          className="text-xs text-slate-500"
          aria-live="polite"
          data-testid={`repeatable-duplicate-error-${field.id}-${rowIndex}-${child.id}`}
        >
          That value is already used in another row.
        </p>
      )}
      </>
    );
    return spreadsheet ? (
      <SpreadsheetCell
        key={child.id}
        headingId={`repeatable-heading-${field.id}-${child.id}`}
        contextId={`repeatable-cell-${field.id}-${rowId}-${child.id}`}
        testId={`repeatable-spreadsheet-cell-${field.id}-${rowIndex}-${child.id}`}
      >
        {content}
      </SpreadsheetCell>
    ) : (
      <div key={child.id} className="space-y-2">{content}</div>
    );
  };

  const renderHiddenFirstColumnAvailabilityResolver = (row, rowId, rowIndex) => {
    if (
      availabilityProbe
      || !hideWhenFirstColumnEmpty
      || !firstChild
      || !(rowHiddenChildIds[rowIndex] || new Set()).has(firstChild.id)
    ) return null;
    const formExcludedValues = resolveRepeatableExcludedValues(
      firstChild,
      rootAllFields || [],
      rootAllFormValues || {},
      field,
    );
    return (
      <div
        key={`availability-resolver-${rowId}-${firstChild.id}`}
        hidden
        aria-hidden="true"
        data-testid={`repeatable-availability-resolver-${field.id}-${rowIndex}`}
      >
        <FormRenderer
          field={{
            ...firstChild,
            repeatable_container_field_id: field.id,
            repeatable_row_id: rowId,
          }}
          value={row[firstChild.id]}
          onChange={() => {}}
          onValidityChange={() => {}}
          memberInfo={memberInfo}
          organizationInfo={organizationInfo}
          selectedOrgGuestAccess={selectedOrgGuestAccess}
          disabled
          hideLabel
          formId={formId}
          formSlug={formSlug}
          formMemberRoleId={formMemberRoleId}
          communicationMemberContext={communicationMemberContext}
          communicationAccess={communicationAccess}
          communicationEligibilityError={communicationEligibilityError}
          communicationEligibilityReady={communicationEligibilityReady}
          allFormValues={row}
          allFields={config.children}
          rootAllFields={rootAllFields}
          rootAllFormValues={rootAllFormValues}
          prefillData={prefillData}
          currentSetOptionLabels={currentSetOptionLabels}
          currentSetExistingBlankFieldsByRow={currentSetExistingBlankFieldsByRow}
          membershipFeeQuote={membershipFeeQuote}
          membershipPaymentMemberId={membershipPaymentMemberId}
          notListedDisplayLabel={notListedDisplayLabel}
          repeatableSiblingUniqueValues={repeatableSiblingUniqueValues(uniquenessRows, firstChild, rowId)}
          repeatableFormExcludedValues={formExcludedValues}
          preserveValueWhenUnavailable
          onRepeatableAvailabilityChange={state => reportFirstColumnAvailability(rowId, state)}
          repeatableAvailabilitySupport={firstColumnSupport}
        />
      </div>
    );
  };

  const spreadsheet = config.layout === REPEATABLE_ROW_LAYOUT_SPREADSHEET;
  const spreadsheetGridStyle = {
    gridTemplateColumns: `repeat(${config.children.length}, minmax(12rem, 1fr)) 2.75rem`,
  };
  const spreadsheetMinWidth = `${Math.max(28, (config.children.length * 12) + 2.75)}rem`;

  return (
    <div className="space-y-3" data-testid={`repeatable-rows-${field.id}`}>
      {rows.map((row, rowIndex) => renderHiddenFirstColumnAvailabilityResolver(
        row,
        row._row_id,
        rowIndex,
      ))}
      {spreadsheet ? (
        <div
          className="overflow-x-auto rounded-lg border border-slate-200"
          data-testid={`repeatable-spreadsheet-${field.id}`}
        >
          <div style={{ minWidth: spreadsheetMinWidth }}>
            <div
              className="grid items-end gap-3 border-b border-slate-200 bg-slate-50 px-3 py-2"
              style={spreadsheetGridStyle}
              data-testid={`repeatable-spreadsheet-header-${field.id}`}
            >
              {config.children.map(child => (
                <div
                  key={child.id}
                  id={`repeatable-heading-${field.id}-${child.id}`}
                  className="text-xs font-medium text-slate-700"
                >
                  {child.label || 'Untitled field'}
                  {child.required && <span className="ml-1 text-red-500">*</span>}
                  {child.description && (
                    <p className="mt-0.5 font-normal text-slate-500">{child.description}</p>
                  )}
                </div>
              ))}
              <span className="sr-only">Actions</span>
            </div>
            {rows.map((row, rowIndex) => {
              const rowId = row._row_id;
              return (
                <fieldset
                  key={rowId}
                  className="grid items-start gap-3 border-b border-slate-100 px-3 py-3 last:border-b-0"
                  style={spreadsheetGridStyle}
                  data-testid={`repeatable-row-${field.id}-${rowIndex}`}
                >
                  <legend className="sr-only">{field.label || 'Repeated row'} {rowIndex + 1}</legend>
                  {config.children.map(child => renderChild(child, row, rowId, rowIndex, true))}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="mt-0.5 text-slate-500 hover:text-red-600"
                    disabled={disabled || rows.length <= config.min_rows}
                    onClick={() => removeRow(rowId)}
                    aria-label={`Remove row ${rowIndex + 1}`}
                    title={`Remove row ${rowIndex + 1}`}
                    data-testid={`button-remove-repeatable-row-${field.id}-${rowIndex}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </fieldset>
              );
            })}
          </div>
        </div>
      ) : rows.map((row, rowIndex) => {
        const rowId = row._row_id;
        return (
          <fieldset
            key={rowId}
            className="space-y-4 rounded-lg border border-slate-200 bg-slate-50/60 p-4"
            data-testid={`repeatable-row-${field.id}-${rowIndex}`}
          >
            <legend className="sr-only">{field.label || 'Repeated row'} {rowIndex + 1}</legend>
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium text-slate-700" aria-hidden="true">Row {rowIndex + 1}</p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled || rows.length <= config.min_rows}
                onClick={() => removeRow(rowId)}
                aria-label={`Remove row ${rowIndex + 1}`}
                data-testid={`button-remove-repeatable-row-${field.id}-${rowIndex}`}
              >
                <X className="mr-1 h-4 w-4" /> Remove
              </Button>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {config.children.map(child => renderChild(child, row, rowId, rowIndex))}
            </div>
          </fieldset>
        );
      })}
      <Button
        type="button"
        variant="outline"
        disabled={disabled || rows.length >= config.max_rows}
        onClick={addRow}
        aria-label={`${config.add_row_label}; ${rows.length} of ${config.max_rows} rows`}
        data-testid={`button-add-repeatable-row-${field.id}`}
      >
        <Plus className="mr-2 h-4 w-4" /> {config.add_row_label}
      </Button>
      <p className="text-xs text-slate-500" aria-live="polite">
        {rows.length} of {config.max_rows} rows
      </p>
    </div>
  );
}

function CountryCombobox({ countries, value, onChange, disabled, placeholder, fieldId, notListedLabel = '' }) {
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  // Support both country codes (legacy) and country names for backwards compatibility
  const selectedCountry = countries.find(c => c.name === value || c.code === value);
  const selectedLabel = value === FORM_NOT_LISTED_VALUE ? notListedLabel : selectedCountry?.name;
  
  // Filter countries based on search query while maintaining alphabetical order
  const filteredCountries = searchQuery
    ? countries.filter(c => c.name.toLowerCase().includes(searchQuery.toLowerCase()))
    : countries;
  
  return (
    <Popover open={open} onOpenChange={(isOpen) => {
      setOpen(isOpen);
      if (!isOpen) setSearchQuery(""); // Reset search when closing
    }}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="w-full justify-between font-normal"
          data-testid={`select-country-${fieldId}`}
        >
          {selectedLabel || placeholder}
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-full p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput 
            placeholder="Search countries..." 
            value={searchQuery}
            onValueChange={setSearchQuery}
          />
          <CommandList>
            <CommandEmpty>No country found.</CommandEmpty>
            <CommandGroup>
              {notListedLabel && (
                <CommandItem
                  value={FORM_NOT_LISTED_VALUE}
                  onSelect={() => {
                    onChange(FORM_NOT_LISTED_VALUE);
                    setOpen(false);
                  }}
                >
                  <Check className={cn("mr-2 h-4 w-4", value === FORM_NOT_LISTED_VALUE ? "opacity-100" : "opacity-0")} />
                  {notListedLabel}
                </CommandItem>
              )}
              {filteredCountries.map((country) => (
                <CommandItem
                  key={country.code}
                  value={country.name}
                  onSelect={() => {
                    onChange(country.name);
                    setOpen(false);
                  }}
                >
                  <Check
                    className={cn(
                      "mr-2 h-4 w-4",
                      (value === country.name || value === country.code) ? "opacity-100" : "opacity-0"
                    )}
                  />
                  {country.name}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function MultiCountryCombobox({ countries, value = [], onChange, disabled, placeholder, fieldId, notListedLabel = '', isSelectionAllowed = () => true }) {
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  // Support both country codes (legacy) and country names for backwards compatibility
  const selectedCountries = countries.filter(c => value.includes(c.name) || value.includes(c.code));

  const nextValueForCountry = (country) => {
    const isSelected = value.includes(country.name) || value.includes(country.code);
    if (isSelected) return value.filter(item => item !== country.name && item !== country.code);
    return [...value.filter(item => item !== FORM_NOT_LISTED_VALUE), country.name];
  };
  const canToggleCountry = (country) => isSelectionAllowed(nextValueForCountry(country));
  const nextNotListedValue = applyExclusiveFormNotListedSelection(value, FORM_NOT_LISTED_VALUE);
  const canToggleNotListed = isSelectionAllowed(nextNotListedValue);

  const searchedCountries = searchQuery
    ? countries.filter(c => c.name.toLowerCase().includes(searchQuery.toLowerCase()))
    : countries;
  const filteredCountries = searchedCountries.filter(country => (
    value.includes(country.name)
    || value.includes(country.code)
    || canToggleCountry(country)
  ));

  const allFilteredSelected = filteredCountries.length > 0 && filteredCountries.every(
    c => value.includes(c.name) || value.includes(c.code)
  );

  const toggleAll = () => {
    let newValue;
    if (allFilteredSelected) {
      const filteredNames = new Set(filteredCountries.map(c => c.name));
      const filteredCodes = new Set(filteredCountries.map(c => c.code));
      newValue = value.filter(v => !filteredNames.has(v) && !filteredCodes.has(v));
    } else {
      const currentWithoutNotListed = value.filter(entry => entry !== FORM_NOT_LISTED_VALUE);
      const currentSet = new Set(currentWithoutNotListed);
      newValue = [...currentWithoutNotListed];
      for (const c of filteredCountries) {
        if (!currentSet.has(c.name) && !currentSet.has(c.code)) {
          newValue.push(c.name);
        }
      }
    }
    if (isSelectionAllowed(newValue)) onChange(newValue);
  };
  const canToggleAll = (() => {
    if (allFilteredSelected) {
      const names = new Set(filteredCountries.map(country => country.name));
      const codes = new Set(filteredCountries.map(country => country.code));
      return isSelectionAllowed(value.filter(item => !names.has(item) && !codes.has(item)));
    }
    const next = value.filter(item => item !== FORM_NOT_LISTED_VALUE);
    const selected = new Set(next);
    for (const country of filteredCountries) {
      if (!selected.has(country.name) && !selected.has(country.code)) next.push(country.name);
    }
    return isSelectionAllowed(next);
  })();
  
  return (
    <Popover open={open} onOpenChange={(isOpen) => {
      setOpen(isOpen);
      if (!isOpen) setSearchQuery("");
    }}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="w-full justify-between font-normal min-h-9 h-auto"
          data-testid={`select-countries-${fieldId}`}
        >
          <span className="flex flex-wrap gap-1 flex-1 text-left">
            {value.includes(FORM_NOT_LISTED_VALUE) ? notListedLabel : selectedCountries.length > 0 ? (
              selectedCountries.length <= 3 ? (
                selectedCountries.map(c => c.name).join(', ')
              ) : (
                `${selectedCountries.length} countries selected`
              )
            ) : (
              <span className="text-muted-foreground">{placeholder}</span>
            )}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-full p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput 
            placeholder="Search countries..." 
            value={searchQuery}
            onValueChange={setSearchQuery}
          />
          <CommandList>
            <CommandEmpty>No country found.</CommandEmpty>
            <CommandGroup>
              {notListedLabel && (value.includes(FORM_NOT_LISTED_VALUE) || canToggleNotListed) && (
                <CommandItem
                  value={FORM_NOT_LISTED_VALUE}
                  disabled={!canToggleNotListed}
                  onSelect={() => canToggleNotListed && onChange(nextNotListedValue)}
                >
                  <Check className={cn("mr-2 h-4 w-4", value.includes(FORM_NOT_LISTED_VALUE) ? "opacity-100" : "opacity-0")} />
                  {notListedLabel}
                </CommandItem>
              )}
              <CommandItem
                onSelect={toggleAll}
                disabled={!canToggleAll}
                className="font-medium text-primary"
                data-testid={`toggle-all-countries-${fieldId}`}
              >
                <Check
                  className={cn(
                    "mr-2 h-4 w-4",
                    allFilteredSelected ? "opacity-100" : "opacity-0"
                  )}
                />
                {allFilteredSelected ? 'Deselect All' : 'Select All'}
              </CommandItem>
              {filteredCountries.map((country) => (
                <CommandItem
                  key={country.code}
                  value={country.name}
                  disabled={!canToggleCountry(country)}
                  onSelect={() => canToggleCountry(country) && onChange(nextValueForCountry(country))}
                >
                  <Check
                    className={cn(
                      "mr-2 h-4 w-4",
                      (value.includes(country.name) || value.includes(country.code)) ? "opacity-100" : "opacity-0"
                    )}
                  />
                  {country.name}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function credentialDiscriminator(value) {
  if (!value) return 'none';
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${value.length}-${(hash >>> 0).toString(36)}`;
}

function CommunicationPreferencesField({ field, value, onChange, disabled, memberInfo, formId, formMemberRoleId, communicationMemberContext, communicationAccess, communicationEligibilityReady, communicationEligibilityError, conditionalResolution }) {
  const initializedDefaults = useRef(false);
  const existingMemberId = communicationAccess?.memberId;
  const useMemberCategories = Boolean(formId && (existingMemberId || communicationAccess?.createsMember));
  const tenant = publicClient.getTenantSlug();
  const applicantToken = communicationAccess?.applicantContinuationToken;
  const draftToken = communicationAccess?.draftToken;
  const sourceAnswers = communicationAccess?.createsMember ? communicationAccess.sourceAnswers : null;
  const sourceAnswerIdentity = credentialDiscriminator(JSON.stringify(sourceAnswers || {}));
  const categoryIdentity = [
    tenant, formId, field.id, existingMemberId,
    communicationAccess?.sessionMemberId,
    credentialDiscriminator(applicantToken), credentialDiscriminator(draftToken), sourceAnswerIdentity,
  ].join(':');
  const lastCategoryIdentity = useRef(categoryIdentity);
  if (lastCategoryIdentity.current !== categoryIdentity) {
    initializedDefaults.current = false;
    lastCategoryIdentity.current = categoryIdentity;
  }
  const { data: allCategories, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: useMemberCategories
      ? ['form-communication-categories', tenant, formId, field.id, existingMemberId,
        communicationAccess?.sessionMemberId || null, Boolean(communicationAccess?.sessionValidated),
        credentialDiscriminator(applicantToken), credentialDiscriminator(draftToken), sourceAnswerIdentity]
      : ['public-communication-categories', tenant],
    queryFn: () => useMemberCategories
      ? publicClient.listFormCommunicationCategories({
          formId, fieldId: field.id, memberId: existingMemberId,
          sourceAnswers, applicantContinuationToken: applicantToken, draftToken,
        })
      : publicClient.listCommunicationCategories(),
    enabled: communicationEligibilityReady && !communicationEligibilityError,
    staleTime: useMemberCategories ? 0 : 5 * 60 * 1000,
    gcTime: useMemberCategories ? 0 : 5 * 60 * 1000,
  });

  const allowedIds = Array.isArray(field.allowed_category_ids) ? field.allowed_category_ids : [];
  const allowedIdsKey = allowedIds.join(',');
  const defaultSelectedIds = Array.isArray(field.default_selected_category_ids)
    ? field.default_selected_category_ids
    : [];
  const defaultSelectedIdsKey = defaultSelectedIds.join(',');

  const categories = useMemo(() => {
    const effectiveRoleId = formMemberRoleId || memberInfo?.role_id;
    // Form-scoped responses are already audience/role-authorized by the server
    // and intentionally omit the public category metadata.
    const staticallyFiltered = useMemberCategories
      ? (allCategories || []).filter(category => allowedIds.length === 0 || allowedIds.includes(category.id))
      : filterFormCommunicationCategories(allCategories, {
          memberContext: communicationMemberContext || Boolean(memberInfo?.id || effectiveRoleId),
          roleId: effectiveRoleId,
          allowedIds,
        });
    return intersectConditionalOptions(staticallyFiltered, conditionalResolution, cat => cat.id);
  }, [allCategories, formMemberRoleId, memberInfo?.id, memberInfo?.role_id, communicationMemberContext, allowedIdsKey, conditionalResolution, useMemberCategories]);

  useEffect(() => {
    if (!communicationEligibilityReady || initializedDefaults.current || isFetching || isError || !Array.isArray(allCategories) || categories.length === 0) return;
    initializedDefaults.current = true;
    const initialValue = initializeCommunicationPreferenceDefaults({
      value,
      categories,
      defaultSelectedCategoryIds: defaultSelectedIds,
    });
    if (initialValue) onChange(initialValue);
  }, [categories, communicationEligibilityReady, defaultSelectedIdsKey, isFetching, isError, allCategories, onChange, value]);

  useEffect(() => {
    if (!communicationEligibilityReady || isFetching || isError || !Array.isArray(allCategories) || !value || typeof value !== 'object' || Array.isArray(value)) return;
    const allowed = new Set(categories.map((category) => category.id));
    const next = Object.fromEntries(Object.entries(value).filter(([id]) => allowed.has(id)));
    if (Object.keys(next).length !== Object.keys(value).length) onChange(next);
  }, [categories, communicationEligibilityReady, isFetching, isError, allCategories, value, onChange]);

  if (communicationEligibilityError) {
    return (
      <div role="alert" className="text-sm text-red-700">
        Could not load member eligibility: {communicationEligibilityError.message || 'Please try again.'}
        <button type="button" className="ml-2 underline" onClick={() => communicationEligibilityError.retry()}>Retry</button>
      </div>
    );
  }

  if (!communicationEligibilityReady || isLoading) {
    return (
      <div className="flex items-center gap-2 text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading communication preferences...
      </div>
    );
  }

  if (isError || (!allCategories && !isLoading)) {
    return (
      <div role="alert" className="text-sm text-red-700">
        Could not load communication preferences: {error?.message || 'No categories were returned.'}
        <button type="button" className="ml-2 underline" onClick={() => refetch()}>Retry</button>
      </div>
    );
  }

  if (categories.length === 0) {
    return (
      <p className="text-sm text-slate-500">
        No communication preferences available.
      </p>
    );
  }

  const currentPrefs = value || {};

  const handleToggle = (categoryId, isSubscribed) => {
    onChange({
      ...currentPrefs,
      [categoryId]: isSubscribed
    });
  };

  return (
    <div className="space-y-3">
      {categories.map((category) => {
        const isSubscribed = currentPrefs[category.id] === true;
        return (
          <div 
            key={category.id} 
            className="flex items-start gap-3 p-3 bg-slate-50 rounded-lg border border-slate-200"
            data-testid={`comm-pref-category-${category.id}`}
          >
            <Checkbox
              id={`comm-pref-${category.id}`}
              checked={isSubscribed}
              disabled={disabled}
              onCheckedChange={(checked) => handleToggle(category.id, checked)}
              className="mt-0.5"
              data-testid={`checkbox-comm-pref-${category.id}`}
            />
            <div className="flex-1">
              <Label 
                htmlFor={`comm-pref-${category.id}`} 
                className="font-medium cursor-pointer"
              >
                {category.name}
              </Label>
              {category.description && (
                <p className="text-xs text-slate-500 mt-0.5">{category.description}</p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function FormRenderer({ field, value: suppliedValue, onChange, onCartChange, onGroupInitialSelection, onFormNotListedTextChange, onFileUploadStateChange, memberInfo, organizationInfo, selectedOrgGuestAccess = null, disabled = false, inheritedFieldLock = false, onValidityChange, onRelationshipEmptyStateChange, onRecordSelectionOptionsChange, onRepeatableAvailabilityChange, onRepeatableVisibilityChange, repeatableAvailabilitySupport = null, preserveValueWhenUnavailable = false, autoFocus = false, hideLabel = false, formId = null, formSlug = null, formMemberRoleId = null, communicationMemberContext = false, communicationAccess = null, communicationEligibilityReady = true, communicationEligibilityError = null, groupInitialSelectionReady = false, allFormValues = {}, prefillData = null, currentSetOptionLabels = null, currentSetExistingBlankFieldsByRow = null, allFields = [], membershipFeeQuote = null, notListedDisplayLabel = '', rootAllFields = null, rootAllFormValues = null, repeatableSiblingUniqueValues: siblingUniqueValues = [], repeatableFormExcludedValues: formExcludedValues = [], hiddenFieldIds = new Set(), parentHidden = false, availabilityProbe = false, suppressPaymentSummary = false, membershipPaymentMemberId = null }) {
  const amendment = useFormAmendmentUpload();
  const isAwardAmendment = !!amendment;
  const amendmentRef = useRef(amendment);
  amendmentRef.current = amendment;
  const amendmentChoiceEnabled = !isAwardAmendment || (
    !amendment.locked && !field.repeatable_container_field_id
    && ['relationship_dropdown', 'organisation_dropdown', 'organisation_group_dropdown'].includes(field.type)
    && amendment.canQueryChoices?.(field) === true
  );
  const amendmentChoiceOptions = isAwardAmendment ? {
    retry: false, staleTime: 0, gcTime: 0,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
  } : {};
  const checkedChoiceQuery = async (signal, query) => {
    const check = () => {
      if (!isAwardAmendment) return;
      amendmentRef.current.assertChoiceAccess(field);
      if (publicClient.getTenantSlug() !== amendmentRef.current.choiceTenantSlug) throw new Error('Ordinary form choice organisation context changed. Reload this application.');
    };
    check();
    const result = await query(signal);
    check();
    if (isAwardAmendment) {
      const options = field.type === 'relationship_dropdown' ? normalizeRelationshipOptions(result) : result;
      if (!Array.isArray(options) || options.some(option => !option || typeof option.id !== 'string'
        || typeof (field.type === 'relationship_dropdown' ? option.label : option.name) !== 'string')) {
        throw new Error('Ordinary form choices were incomplete. Saved linked evidence remains read-only.');
      }
    }
    return result;
  };
  // This context exists only in the isolated evidence editor and is inherited
  // by canonical repeatable children as well as their parent renderer.
  preserveValueWhenUnavailable = preserveValueWhenUnavailable || !!amendment;
  const prefillLocked = useFormPrefillLocked();
  disabled = disabled || prefillLocked;
  autoFocus = autoFocus && !prefillLocked;
  const resolvedFieldValue = resolveFormRendererFieldValue({
    field,
    fields: allFields,
    values: allFormValues,
    value: suppliedValue,
  });
  const value = resolvedFieldValue.value;
  // Only trusted, authorized current-set responses may label a persisted
  // selection which is absent from today's option query. This makes legacy
  // static/cascade values reviewable without treating a browser-supplied ID as
  // an available option or weakening dependency checks.
  const trustedCurrentSetOptionLabels = currentSetOptionLabels
    || prefillData?.departmentCurrentSetOptionLabels || {};
  const currentSetFieldOptions = trustedCurrentSetOptionLabels?.[field.id]
    || trustedCurrentSetOptionLabels?.[String(field.id)]
    || trustedCurrentSetOptionLabels?.[field.repeatable_container_field_id]?.[field.id]
    || [];
  const persistedValues = Array.isArray(value) ? value : [value];
  const authorizedPersistedOptions = useMemo(() => {
    const options = Array.isArray(currentSetFieldOptions)
      ? currentSetFieldOptions
      : ((currentSetFieldOptions?.id || currentSetFieldOptions?.value)
        ? [currentSetFieldOptions]
        : Object.entries(currentSetFieldOptions || {}).map(([id, label]) => ({ id, label })));
    const values = new Set(persistedValues.filter(item => item !== undefined && item !== null && item !== '')
      .map(item => String(item)));
    return options.map(option => ({
      id: String(option?.id ?? option?.value ?? ''),
      label: String(option?.label ?? option?.name ?? option?.value ?? ''),
    })).filter(option => option.id && option.label && values.has(option.id));
  }, [currentSetFieldOptions, persistedValues.join('\u0000')]);
  const hasNotListedSelection = supportsFormNotListedChoice(field)
    && containsFormNotListedValue(value);
  const notListedText = resolveRawFormNotListedText(field, allFormValues);
  const hasStoredNotListedText = allFormValues?.[FORM_NOT_LISTED_TEXT_KEY]?.[field.id] !== undefined;
  const [showOtherInput, setShowOtherInput] = useState(false);
  const [otherValue, setOtherValue] = useState('');
  const lastTypedOtherValueRef = useRef(null);
  const activeCheckboxOtherRef = useRef(null);
  // Keep search above the overlay so a keyboard-constrained dialog handoff
  // does not discard the respondent's query when its content remounts.
  const [relationshipSearch, setRelationshipSearch] = useState('');
  const [domainError, setDomainError] = useState('');
  const [domainInfoMessage, setDomainInfoMessage] = useState('');
  const [emailFormatError, setEmailFormatError] = useState('');
  const [urlFormatError, setUrlFormatError] = useState('');
  const [repeatableContainerHidden, setRepeatableContainerHidden] = useState(false);
  const [futureDateNow, setFutureDateNow] = useState(() => new Date());
  const lastNotListedValidity = useRef();
  const lastFutureDateValidity = useRef();
  const futureDateValidityFieldId = useRef(field.id);
  // Submission viewers render completed answers with disabled=true. Keep
  // those historical values readable without presenting a new-entry error;
  // locked fields in an editable form still validate because disabled is false.
  const isRepeatableDate = field.type === 'date' && Boolean(field.repeatable_container_field_id);
  const repeatableDateConfig = isRepeatableDate ? repeatableDateSettings(field) : null;
  const isRestrictedRepeatableDate = !disabled
    && isRepeatableDate
    && repeatableDateConfig?.restriction !== 'any';
  const isFutureOnlyDate = !disabled && field.type === 'date' && field.future_only === true && !isRepeatableDate;
  const isDateValidationActive = isRepeatableDate || isFutureOnlyDate;
  const dateElementId = field.repeatable_row_id
    ? `${field.id}-${field.repeatable_row_id}`
    : field.id;
  const futureDateMinimum = isFutureOnlyDate ? tomorrowUtcDate(futureDateNow) : undefined;
  const dateValidationError = isRepeatableDate
    ? (!disabled ? repeatableDateError(field, value, { now: futureDateNow }) : null)
    : (isFutureOnlyDate ? futureDateError(field, value, { now: futureDateNow }) : null);
  const futureDateValidationError = dateValidationError;
  const conditionalResolution = useMemo(
    () => resolveConditionalFilters({ field, fields: allFields, values: allFormValues }),
    [field, allFields, allFormValues],
  );

  // A date input's min boundary is a UTC calendar boundary. Schedule the
  // refresh at the next boundary itself (rather than polling), and also
  // refresh whenever a suspended tab becomes active again.
  useEffect(() => {
    if (!isFutureOnlyDate && !isRestrictedRepeatableDate) return undefined;
    const refreshBoundary = () => setFutureDateNow(new Date());
    let boundaryTimer;
    const scheduleBoundaryRefresh = () => {
      if (boundaryTimer) clearTimeout(boundaryTimer);
      const now = new Date();
      const nextUtcMidnight = new Date(Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + 1,
      ));
      const delay = Math.max(100, nextUtcMidnight.getTime() - now.getTime());
      boundaryTimer = setTimeout(() => {
        refreshBoundary();
        scheduleBoundaryRefresh();
      }, delay);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshBoundary();
        scheduleBoundaryRefresh();
      }
    };
    const handleFocus = () => {
      refreshBoundary();
      scheduleBoundaryRefresh();
    };
    refreshBoundary();
    scheduleBoundaryRefresh();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocus);
    return () => {
      clearTimeout(boundaryTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
    };
  }, [isFutureOnlyDate, isRestrictedRepeatableDate]);

  useEffect(() => {
    const fieldIdChanged = futureDateValidityFieldId.current !== field.id;
    if (fieldIdChanged) {
      futureDateValidityFieldId.current = field.id;
      lastFutureDateValidity.current = undefined;
    }
    if (!isDateValidationActive) {
      if (fieldIdChanged || lastFutureDateValidity.current !== undefined) {
        lastFutureDateValidity.current = true;
        onValidityChange?.(field.id, true);
      }
      return;
    }
    const valid = !futureDateValidationError;
    if (lastFutureDateValidity.current === valid) return;
    lastFutureDateValidity.current = valid;
    onValidityChange?.(field.id, valid);
  }, [field.id, futureDateValidationError, isDateValidationActive, onValidityChange]);

  useEffect(() => {
    if (resolvedFieldValue.needsCanonicalValue) {
      onChange(value);
    }
  }, [resolvedFieldValue.needsCanonicalValue, onChange, value]);

  useEffect(() => {
    if (!supportsFormNotListedChoice(field) || hasNotListedSelection) return;
    if (hasStoredNotListedText) onFormNotListedTextChange?.('');
  }, [field, hasNotListedSelection, hasStoredNotListedText, onFormNotListedTextChange]);

  useEffect(() => {
    if (!supportsFormNotListedChoice(field)) return;
    const valid = !hasNotListedSelection || (
      Boolean(notListedText.trim())
        && notListedText.trim().length <= FORM_NOT_LISTED_TEXT_MAX_LENGTH
    );
    if (lastNotListedValidity.current === valid) return;
    lastNotListedValidity.current = valid;
    onValidityChange?.(field.id, valid);
  }, [field, hasNotListedSelection, notListedText, onValidityChange]);
  
  // Author locks (including container locks) disable controls, not configured
  // initialization. The separate disabled prop identifies a read-only surface.
  const isFieldDisabled = field.locked || inheritedFieldLock || disabled || prefillLocked;

  const domainErrorRef = useRef('');
  const emailFormatErrorRef = useRef('');

  // Basic email format validation
  const validateEmailFormat = (email) => {
    if (!email) {
      setEmailFormatError('');
      emailFormatErrorRef.current = '';
      onValidityChange?.(field.id, !domainErrorRef.current);
      return true;
    }
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailPattern.test(email)) {
      setEmailFormatError('Please enter a valid email address');
      emailFormatErrorRef.current = 'Please enter a valid email address';
      onValidityChange?.(field.id, false);
      return false;
    }
    setEmailFormatError('');
    emailFormatErrorRef.current = '';
    onValidityChange?.(field.id, !domainErrorRef.current);
    return true;
  };

  // Basic URL format validation
  const validateUrlFormat = (url) => {
    if (!url) {
      setUrlFormatError('');
      onValidityChange?.(field.id, true);
      return true;
    }
    const urlPattern = /^(https?:\/\/)?([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(\/.*)?$/;
    if (!urlPattern.test(url)) {
      setUrlFormatError('Please enter a valid web address (e.g., https://example.com)');
      onValidityChange?.(field.id, false);
      return false;
    }
    setUrlFormatError('');
    onValidityChange?.(field.id, true);
    return true;
  };

  // Domain validation helper for email fields
  const validateEmailDomain = (email) => {
    const buildEnforcedGuestMessage = () => {
      if (selectedOrgGuestAccess?.unlimited) {
        return 'This organisation enforces guest access — a guest account will be created with permanent access.';
      }
      const days = Number(selectedOrgGuestAccess?.default_period_days);
      if (Number.isFinite(days) && days > 0) {
        return `This organisation enforces guest access — a guest account will be created with ${days} day${days === 1 ? '' : 's'} of access.`;
      }
      return 'This organisation enforces guest access — a guest account will be created for this organisation.';
    };

    if (!field.validate_org_domain) {
      setDomainError('');
      setDomainInfoMessage(selectedOrgGuestAccess?.enforced ? buildEnforcedGuestMessage() : '');
      domainErrorRef.current = '';
      return;
    }
    
    if (!organizationInfo) {
      const err = 'Domain validation requires an organisation. Please ensure you are associated with an organisation.';
      setDomainError(err);
      setDomainInfoMessage('');
      domainErrorRef.current = err;
      onValidityChange?.(field.id, false);
      return;
    }

    if (selectedOrgGuestAccess?.enforced) {
      setDomainError('');
      setDomainInfoMessage(buildEnforcedGuestMessage());
      domainErrorRef.current = '';
      onValidityChange?.(field.id, !emailFormatErrorRef.current);
      return;
    }
    
    if (!email) {
      setDomainError('');
      setDomainInfoMessage('');
      domainErrorRef.current = '';
      onValidityChange?.(field.id, !emailFormatErrorRef.current);
      return;
    }
    
    const emailParts = email.split('@');
    if (emailParts.length !== 2 || !emailParts[1]) {
      setDomainError('');
      setDomainInfoMessage('');
      domainErrorRef.current = '';
      return;
    }
    const emailDomain = emailParts[1].toLowerCase();
    
    const allowedDomains = [];
    if (organizationInfo.verified_domains && Array.isArray(organizationInfo.verified_domains)) {
      organizationInfo.verified_domains.forEach(d => {
        if (d) allowedDomains.push(d.toLowerCase());
      });
    }

    // Helper: when an org is selected and that org accepts guests, the domain
    // restriction is bypassed with a friendly info message instead of an error.
    // Mirrors the backend (resolveGuestStampForNewMember) which falls back to
    // the tenant default period when the org has no override — so we must not
    // block here just because period_days is missing.
    const tryGuestBypass = () => {
      if (!selectedOrgGuestAccess?.accepts_guests) return false;
      let msg;
      if (selectedOrgGuestAccess.unlimited) {
        msg = "Your email isn't on this organisation's verified domain list — a guest account will be created with permanent access.";
      } else {
        const days = Number(selectedOrgGuestAccess.default_period_days);
        if (Number.isFinite(days) && days > 0) {
          msg = `Your email isn't on this organisation's verified domain list — a guest account will be created with ${days} day${days === 1 ? '' : 's'} of access.`;
        } else {
          msg = "Your email isn't on this organisation's verified domain list — a guest account will be created for this organisation.";
        }
      }
      setDomainError('');
      setDomainInfoMessage(msg);
      domainErrorRef.current = '';
      onValidityChange?.(field.id, !emailFormatErrorRef.current);
      return true;
    };

    const orgLabel = organizationInfo?.name ? `${organizationInfo.name}` : 'the selected organisation';

    if (allowedDomains.length === 0) {
      if (tryGuestBypass()) return;
      const err = `${orgLabel} isn't currently accepting registrations through this form.`;
      setDomainError(err);
      setDomainInfoMessage('');
      domainErrorRef.current = err;
      onValidityChange?.(field.id, false);
      return;
    }
    
    if (!allowedDomains.includes(emailDomain)) {
      if (tryGuestBypass()) return;
      const domainList = allowedDomains.join(', ');
      const err = `Email domain must be one of the verified domains for ${orgLabel}: ${domainList}`;
      setDomainError(err);
      setDomainInfoMessage('');
      domainErrorRef.current = err;
      onValidityChange?.(field.id, false);
    } else {
      setDomainError('');
      setDomainInfoMessage('');
      domainErrorRef.current = '';
      onValidityChange?.(field.id, !emailFormatErrorRef.current);
    }
  };

  const organizationSourceAnswers = useMemo(
    () => projectConditionalSourceValues({ field, fields: allFields, values: allFormValues }),
    [field, allFields, allFormValues],
  );
  // A repeatable organisation field may explicitly depend on an earlier
  // form-level group. Add only that persisted dependency to the request; row
  // values must not be populated with unrelated root answers.
  const scopedOrganizationSourceAnswers = useMemo(() => {
    if (
      field.type !== 'organisation_dropdown'
      || field.organisation_group_parent_scope !== 'form'
      || !field.organisation_group_parent_field_id
    ) return organizationSourceAnswers;
    const parent = resolveSavedFormField(rootAllFields || allFields, field.organisation_group_parent_field_id);
    return {
      ...organizationSourceAnswers,
      [field.organisation_group_parent_field_id]: getSavedFormFieldValue(rootAllFormValues || allFormValues, parent) ?? null,
    };
  }, [field, organizationSourceAnswers, rootAllFields, rootAllFormValues]);
  const [organizationQueryInstance] = useState(() => {
    organizationQueryInstanceSequence += 1;
    return organizationQueryInstanceSequence;
  });
  const organizationAnswersSignature = JSON.stringify(scopedOrganizationSourceAnswers);
  const previousOrganizationAnswersSignature = useRef(organizationAnswersSignature);
  const organizationAnswersRevision = useRef(0);
  if (previousOrganizationAnswersSignature.current !== organizationAnswersSignature) {
    previousOrganizationAnswersSignature.current = organizationAnswersSignature;
    organizationAnswersRevision.current += 1;
  }
  const { data: organisations = [], isLoading: orgsLoading, isError: orgsError } = useQuery({
    queryKey: [
      'public-form-organization-options',
      formSlug,
      formId,
      field.id,
      field.repeatable_container_field_id,
      Boolean(onRepeatableAvailabilityChange),
      organizationQueryInstance,
      organizationAnswersRevision.current,
      ...(isAwardAmendment ? ['award-existing-choices', amendment.choiceScopeKey] : []),
    ],
    queryFn: ({ signal }) => checkedChoiceQuery(signal, () => publicClient.listFormOrganizationOptions(
      formSlug,
      formId,
      field.id,
      scopedOrganizationSourceAnswers,
      field.repeatable_container_field_id,
      null,
      {
        availabilityProbe: Boolean(onRepeatableAvailabilityChange),
        signal,
      },
    )),
    enabled: amendmentChoiceEnabled && field.type === 'organisation_dropdown' && !!(formSlug || formId),
    staleTime: 5 * 60 * 1000,
    ...amendmentChoiceOptions,
  });
  useEffect(() => {
    if (preserveValueWhenUnavailable) return;
    if (shouldClearFilteredOrganisationValue({
      field,
      value,
      organisations,
      optionsLoaded: !orgsLoading,
    })) {
      onChange('');
    }
  }, [
    field.type,
    field.organisation_group_parent_field_id,
    field.not_listed_choice,
    organisations,
    orgsLoading,
    value,
    onChange,
    preserveValueWhenUnavailable,
  ]);

  const { data: organisationGroups = [], isLoading: organisationGroupsLoading, isError: organisationGroupsError, isSuccess: organisationGroupsLoaded } = useQuery({
    queryKey: ['public-form-organisation-group-options', formSlug, formId, field.id, field.repeatable_container_field_id]
      .concat(isAwardAmendment ? ['award-existing-choices', amendment.choiceScopeKey] : []),
    queryFn: ({ signal }) => checkedChoiceQuery(signal, () => publicClient.listFormOrganisationGroupOptions(
      formSlug,
      formId,
      field.id,
      field.repeatable_container_field_id,
      { signal },
    )),
    enabled: amendmentChoiceEnabled && field.type === 'organisation_group_dropdown' && !!(formSlug || formId),
    staleTime: 5 * 60 * 1000,
    ...amendmentChoiceOptions,
  });

  const relationshipValues = field.type === 'relationship_dropdown'
    ? resolveRelationshipDropdownValues({
      field,
      fields: allFields,
      values: allFormValues,
      value,
      rootFields: rootAllFields,
      rootValues: rootAllFormValues,
    })
    : {};
  const relationshipParentValue = relationshipValues.parentValue;
  const relationshipCurrentValue = relationshipValues.currentValue;
  const hasRowOptionSource = field.type === 'relationship_dropdown' && field.option_source !== undefined;
  const usesRowOptionSource = isCustomObjectRowSource(field);
  const relationshipDependencyAnswers = useMemo(() => (
    Object.fromEntries(rowSourceDependencyIds(field).map(sourceId => {
      if (isDistinctRowSource(field) && String(sourceId) === String(field.parent_field_id)) {
        return [sourceId, relationshipParentValue ?? null];
      }
      const source = resolveSavedFormField(allFields, sourceId);
      return [sourceId, getSavedFormFieldValue(allFormValues, source) ?? null];
    }))
  ), [field, allFields, allFormValues, relationshipParentValue]);
  const relationshipDependencySignature = JSON.stringify(relationshipDependencyAnswers);
  const previousRelationshipDependencySignature = useRef(relationshipDependencySignature);
  const relationshipDependencyRevision = useRef(0);
  if (previousRelationshipDependencySignature.current !== relationshipDependencySignature) {
    previousRelationshipDependencySignature.current = relationshipDependencySignature;
    relationshipDependencyRevision.current += 1;
  }
  const relationshipDependenciesReady = !usesRowOptionSource || Object.values(relationshipDependencyAnswers)
    .every(answer => !isRepeatableValueEmpty(answer) && !Array.isArray(answer) && typeof answer !== 'object');
  const [relationshipQueryInstance] = useState(() => {
    relationshipQueryInstanceSequence += 1;
    return relationshipQueryInstanceSequence;
  });
  const {
    data: relationshipOptionPayload,
    isLoading: relationshipOptionsLoading,
    isError: relationshipOptionsError,
    isSuccess: relationshipOptionsLoaded,
    refetch: retryRelationshipOptions,
  } = useQuery({
    queryKey: ['public-form-relationship-options', formSlug, field.id, relationshipParentValue, field.repeatable_container_field_id]
      .concat([relationshipQueryInstance, relationshipDependencyRevision.current])
      .concat(isAwardAmendment ? ['award-existing-choices', amendment.choiceScopeKey] : []),
    queryFn: ({ signal }) => checkedChoiceQuery(signal, () => publicClient.listFormRelationshipOptions(
      formSlug,
      field.id,
      relationshipParentValue,
      field.repeatable_container_field_id,
      usesRowOptionSource ? relationshipDependencyAnswers : null,
      { signal },
    )),
    enabled: amendmentChoiceEnabled && field.type === 'relationship_dropdown' && !!formSlug && (
      hasRowOptionSource
        ? (usesRowOptionSource && relationshipDependenciesReady
          && (!isDistinctRowSource(field) || (!!relationshipParentValue && relationshipParentValue !== FORM_NOT_LISTED_VALUE)))
        : (!!field.parent_field_id && !!relationshipParentValue && relationshipParentValue !== FORM_NOT_LISTED_VALUE)
    ),
    staleTime: 60 * 1000,
    ...amendmentChoiceOptions,
  });
  const amendmentChoiceStatus = field.type === 'organisation_dropdown' ? (orgsError ? 'unavailable' : orgsLoading ? 'pending' : 'resolved')
    : field.type === 'organisation_group_dropdown' ? (organisationGroupsError ? 'unavailable' : organisationGroupsLoading ? 'pending' : 'resolved')
      : relationshipOptionsError ? 'unavailable' : !relationshipOptionsLoaded ? 'pending' : 'resolved';
  useEffect(() => {
    if (!isAwardAmendment || !['relationship_dropdown', 'organisation_dropdown', 'organisation_group_dropdown'].includes(field.type)) return;
    amendmentRef.current?.onChoiceState?.(field.id, amendmentChoiceStatus);
  }, [isAwardAmendment, field.id, field.type, amendmentChoiceStatus]);
  const rawRelationshipOptions = useMemo(
    () => {
      const available = normalizeRelationshipOptions(relationshipOptionPayload);
      const seen = new Set(available.map(option => String(option.id)));
      return [...available, ...authorizedPersistedOptions.filter(option => !seen.has(String(option.id)))];
    },
    [relationshipOptionPayload, authorizedPersistedOptions],
  );
  const relationshipOptions = useMemo(
    () => {
      const options = intersectConditionalOptions(
        prependFormNotListedOption(
        field,
        rawRelationshipOptions,
        (id, label) => ({ id, label }),
        ),
        conditionalResolution,
        option => option.id,
      );
      const seen = new Set(options.map(option => String(option.id)));
      return [...options, ...authorizedPersistedOptions.filter(option => !seen.has(String(option.id)))];
    },
    [field, rawRelationshipOptions, conditionalResolution, authorizedPersistedOptions],
  );
  const relationshipResultIsEmpty = usesRowOptionSource && !isDistinctRowSource(field)
    ? relationshipDependenciesReady && relationshipOptionsLoaded && !relationshipOptionsError
      && rawRelationshipOptions.length === 0
    : isConfirmedEmptyRelationshipResult({
    fieldType: field.type,
    parentValue: relationshipParentValue,
    options: rawRelationshipOptions,
    optionsLoaded: relationshipOptionsLoaded,
    optionsError: relationshipOptionsError,
    });
  const previousRelationshipParent = useRef();

  useEffect(() => {
    if (field.type !== 'relationship_dropdown' || !onRelationshipEmptyStateChange) return;
    onRelationshipEmptyStateChange(
      field.id,
      relationshipResultIsEmpty ? relationshipParentValue : null,
    );
  }, [
    field.id,
    field.type,
    onRelationshipEmptyStateChange,
    relationshipParentValue,
    relationshipResultIsEmpty,
  ]);

  useEffect(() => {
    if (field.type !== 'relationship_dropdown') return;
    const previousParentValue = previousRelationshipParent.current;
    const parentTransitionValue = resolveRelationshipParentTransition({
      field,
      value: relationshipCurrentValue,
      parentValue: relationshipParentValue,
      previousParentValue,
      options: relationshipOptions,
      optionsLoaded: relationshipOptionsLoaded,
    });
    if (preserveValueWhenUnavailable) {
      previousRelationshipParent.current = relationshipParentValue;
      return;
    }
    if (parentTransitionValue !== null) {
      onChange(parentTransitionValue);
    } else if (relationshipValues.needsCanonicalValue) {
      onChange(relationshipCurrentValue);
    }
    previousRelationshipParent.current = relationshipParentValue;
  }, [
    field.type,
    field.not_listed_choice,
    relationshipParentValue,
    relationshipOptions,
    relationshipOptionsLoaded,
    relationshipCurrentValue,
    relationshipValues.needsCanonicalValue,
    onChange,
    preserveValueWhenUnavailable,
  ]);

  // Fetch resource categories for category_multiselect and category_dropdown field types (uses public endpoint)
  const { data: categories = [], isLoading: categoriesLoading } = useQuery({
    queryKey: ['public-resource-categories-for-form'],
    queryFn: async () => await publicClient.listResourceCategories() || [],
    enabled: !isAwardAmendment && (field.type === 'category_multiselect' || field.type === 'category_dropdown'),
    staleTime: 5 * 60 * 1000 // Cache for 5 minutes
  });

  const staticOptions = useMemo(
    () => {
      const options = intersectConditionalOptions(
        (field.options || []).filter(option => typeof option !== 'string' || option.trim() !== ''),
      conditionalResolution,
      );
      const seen = new Set(options.map(option => String(option)));
      return [...options, ...authorizedPersistedOptions
        .filter(option => !seen.has(option.id))
        .map(option => ({ value: option.id, label: option.label, __currentSetLegacy: true }))];
    },
    [field.options, conditionalResolution, authorizedPersistedOptions],
  );
  const staticOptionValue = option => String(
    option && typeof option === 'object' ? (option.value ?? option.id ?? '') : option,
  );
  const staticOptionLabel = option => (
    option && typeof option === 'object' ? (option.label ?? option.name ?? option.value ?? option.id) : option
  );
  const staticKnownOptionValues = useMemo(() => {
    const set = new Set();
    for (const option of (field.options || [])) {
      if (typeof option === 'string' && option.trim() === '') continue;
      set.add(staticOptionValue(option));
    }
    for (const option of staticOptions) {
      set.add(staticOptionValue(option));
    }
    return set;
  }, [field.options, staticOptions]);
  const otherAllowedByConditional = Boolean(field.allow_other) && (
    !conditionalResolution.configured
    || intersectConditionalOptions(['Other'], conditionalResolution).length > 0
  );
  const organisationOptions = useMemo(
    () => intersectConditionalOptions(
      prependFormNotListedOption(field, organisations, (id, name) => ({ id, name })),
      conditionalResolution,
      org => org.id,
    ),
    [field, organisations, conditionalResolution],
  );
  const organisationGroupOptions = useMemo(
    () => intersectConditionalOptions(
      prependFormNotListedOption(field, organisationGroups, (id, name) => ({ id, name })),
      conditionalResolution,
      group => group.id,
    ),
    [field, organisationGroups, conditionalResolution],
  );
  const groupInitialSelectionScope = JSON.stringify([
    formId, formSlug, field.id, field.repeatable_container_field_id, field.repeatable_row_id,
  ]);
  const groupInitialSelectionState = useRef({ scope: null, consumed: false });
  useEffect(() => {
    if (groupInitialSelectionState.current.scope !== groupInitialSelectionScope) {
      groupInitialSelectionState.current = { scope: groupInitialSelectionScope, consumed: false };
    }
    if (isAwardAmendment || field.type !== 'organisation_group_dropdown' || groupInitialSelectionState.current.consumed) return;
    // Parent form resets/restores and authenticated prefill must finish first;
    // otherwise an old form's answers can accidentally consume a new scope.
    if (!groupInitialSelectionReady) return;
    if (hasGroupInitialSelectionAnswer(field, allFormValues, suppliedValue)) {
      groupInitialSelectionState.current.consumed = true;
      return;
    }
    const next = resolveGroupInitialSelection({
      field,
      values: allFormValues,
      value: suppliedValue,
      search: typeof window === 'undefined' ? '' : window.location.search,
      ready: groupInitialSelectionReady && !availabilityProbe && !parentHidden,
      optionsLoaded: organisationGroupsLoaded,
      optionsError: organisationGroupsError,
      conditionalResolution,
      options: organisationGroupOptions,
      disabled,
      optionIsAvailable: candidate => isRepeatableUniqueOptionAvailable(
        candidate, value, field, new Set(siblingUniqueValues.map(item => repeatableUniqueValueKey(item, field))),
      ) && !repeatableSelectionContainsExcludedValue(candidate, field, formExcludedValues),
    });
    const commit = onGroupInitialSelection || onChange;
    if (next === null || typeof commit !== 'function') return;
    // Latch before calling the normal change pipeline (including its dependent
    // Organisation reset/query behaviour). Refetches and clears never reapply.
    groupInitialSelectionState.current.consumed = true;
    commit(next);
  }, [
    groupInitialSelectionScope, field, suppliedValue, allFormValues, groupInitialSelectionReady,
    availabilityProbe, parentHidden, organisationGroupsLoaded, organisationGroupsError,
    organisationGroupOptions, conditionalResolution, disabled, onChange, onGroupInitialSelection,
    siblingUniqueValues, formExcludedValues,
  ]);
  // Conditional display-name copying consumes only this respondent-scoped
  // option material. Reporting pending and failed states is as important as
  // reporting labels: callers clear any old derived text and block submission
  // rather than accidentally preserving an ID or an obsolete name.
  useEffect(() => {
    const amendmentDirectory = isAwardAmendment && !field.repeatable_container_field_id && field.option_source === undefined
      && ['organisation_dropdown', 'organisation_group_dropdown', 'relationship_dropdown'].includes(field.type);
    // In amendments this reports option membership for validation only, not
    // conditional copying or entity actions (including multi-select sources).
    if (!onRecordSelectionOptionsChange || (!isSupportedDisplayNameCopySource(field) && !amendmentDirectory)) return;
    const scope = recordSelectionOptionScope(field, allFields, allFormValues);
    let status = 'resolved';
    let options = [];
    if (field.type === 'organisation_dropdown') {
      status = orgsLoading ? 'pending' : (orgsError ? 'unavailable' : 'resolved');
      options = organisationOptions.map(option => ({ id: option.id, label: option.name || option.label }));
    } else if (field.type === 'organisation_group_dropdown') {
      status = organisationGroupsLoading ? 'pending' : (organisationGroupsError ? 'unavailable' : 'resolved');
      options = organisationGroupOptions.map(option => ({ id: option.id, label: option.name || option.label }));
    } else {
      const relationshipPending = relationshipOptionsLoading
        || (!relationshipOptionsLoaded && !!relationshipParentValue);
      status = relationshipPending ? 'pending' : (relationshipOptionsError ? 'unavailable' : 'resolved');
      options = relationshipOptions.map(option => ({ id: option.id, label: option.label || option.name }));
    }
    onRecordSelectionOptionsChange(field.id, { status, options, scope });
  }, [
    isAwardAmendment, field, allFields, allFormValues, onRecordSelectionOptionsChange, orgsLoading, orgsError, organisationOptions,
    organisationGroupsLoading, organisationGroupsError, organisationGroupOptions,
    relationshipOptionsLoading, relationshipOptionsLoaded, relationshipOptionsError,
    relationshipParentValue, relationshipOptions,
  ]);
  const imageButtonOptions = useMemo(
    () => intersectConditionalOptions(field.image_options || [], conditionalResolution, option => option.value),
    [field.image_options, conditionalResolution],
  );
  const availableCountryOptions = useMemo(() => {
    const restricted = field.all_countries !== false
      ? COUNTRIES
      : COUNTRIES.filter(country => (field.selected_countries || []).includes(country.code));
    return intersectConditionalOptions(restricted, conditionalResolution, country => [country.code, country.name]);
  }, [field.all_countries, field.selected_countries, conditionalResolution]);
  const availableCountryNotListedLabel = useMemo(() => {
    const label = notListedDisplayLabel || formNotListedChoiceLabel(field);
    if (!label) return '';
    const options = intersectConditionalOptions(
      [{ code: FORM_NOT_LISTED_VALUE, name: label }],
      conditionalResolution,
      option => option.code,
    );
    return options.length > 0 ? label : '';
  }, [field, conditionalResolution, notListedDisplayLabel]);
  const categoryDropdownOptions = useMemo(() => {
    const selected = categories.find(category => category.id === field.category_id);
    return intersectConditionalOptions(
      prependFormNotListedOption(
        field,
        selected?.subcategories || [],
        (value, label) => ({ value, label, synthetic: true }),
      ),
      conditionalResolution,
      option => option?.value ?? option,
    );
  }, [categories, field, conditionalResolution]);
  const categoryMultiselectAllowedValues = useMemo(() => {
    const filtered = field.allowed_category_ids?.length > 0
      ? categories.filter(category => field.allowed_category_ids.includes(category.id))
      : categories;
    const values = filtered.flatMap(category => category.subcategories || []);
    return intersectConditionalOptions(
      prependFormNotListedOption(field, values, value => value),
      conditionalResolution,
    );
  }, [categories, field, conditionalResolution]);
  const { data: customFieldDef, isLoading: customFieldLoading } = useQuery({
    queryKey: ['public-custom-field', field.custom_field_id, formId],
    queryFn: async () => await publicClient.getCustomField(field.custom_field_id, formId) || null,
    enabled: !isAwardAmendment && field.type === 'custom_field' && !!field.custom_field_id,
    staleTime: 5 * 60 * 1000,
  });
  const customFieldOptions = useMemo(
    () => intersectConditionalOptions(
      customFieldDef?.options || field.options || [],
      conditionalResolution,
      option => option?.value ?? option?.label ?? option,
    ),
    [customFieldDef?.options, field.options, conditionalResolution],
  );
  const repeatableComparisonField = field.type === 'custom_field' && customFieldDef?.field_type
    ? { ...field, custom_field_type: customFieldDef.field_type }
    : field;
  const repeatableExcludedValueKeys = new Set(
    siblingUniqueValues.map(item => repeatableUniqueValueKey(item, repeatableComparisonField)),
  );
  const repeatableOptionIsAvailable = (optionValue) => (
    !repeatableSelectionContainsExcludedValue(
      optionValue,
      repeatableComparisonField,
      formExcludedValues,
    )
    && isRepeatableUniqueOptionAvailable(
      optionValue,
      value,
      repeatableComparisonField,
      repeatableExcludedValueKeys,
    )
  );
  const repeatableSelectionIsAvailable = (nextValue) => (
    !repeatableSelectionContainsExcludedValue(
      nextValue,
      repeatableComparisonField,
      formExcludedValues,
    )
    && isRepeatableUniqueOptionAvailable(
      nextValue,
      value,
      repeatableComparisonField,
      repeatableExcludedValueKeys,
    )
  );
  useEffect(() => {
    if (preserveValueWhenUnavailable) return;
    const next = removeRepeatableExcludedSelection(
      value,
      repeatableComparisonField,
      formExcludedValues,
    );
    if (next !== value) onChange(next);
  }, [
    value,
    repeatableComparisonField,
    formExcludedValues,
    onChange,
    preserveValueWhenUnavailable,
  ]);
  const customCountryOptions = useMemo(() => {
    const restricted = customFieldDef?.all_countries !== false
      ? COUNTRIES
      : COUNTRIES.filter(country => (customFieldDef?.selected_countries || []).includes(country.code));
    return intersectConditionalOptions(restricted, conditionalResolution, country => [country.code, country.name]);
  }, [customFieldDef?.all_countries, customFieldDef?.selected_countries, conditionalResolution]);

  const repeatableFirstColumnAvailability = useMemo(() => {
    if (!onRepeatableAvailabilityChange) return null;
    const resolver = repeatableRowSupport.repeatableEmptyAvailabilitySupport;
    let support = repeatableAvailabilitySupport || { supported: false, reason: 'unsupported' };
    if (!repeatableAvailabilitySupport && typeof resolver === 'function') {
      support = resolver(field) || support;
    }

    let options = [];
    let loading = false;
    let error = false;
    let loaded = true;
    let prerequisiteMissing = false;
    let optionCountOverride = null;

    if (field.type === 'organisation_dropdown') {
      // Count the resolver's organisation domain after the saved conditional
      // filter has been applied, but before sibling uniqueness. This keeps the
      // opt-in availability projection in parity with the client fallback
      // rule (including an excluded Not Listed sentinel) while preserving the
      // underlying domain when another row already selected an option.
      const availableOrganisations = organisationOptions.filter(organisation => (
        organisation.id !== FORM_NOT_LISTED_VALUE
        && !repeatableSelectionContainsExcludedValue(
          organisation.id,
          field,
          formExcludedValues,
        )
      ));
      const notListedAvailable = hasEnabledFormNotListedChoice(field)
        && organisationOptions.some(option => option.id === FORM_NOT_LISTED_VALUE)
        && !repeatableSelectionContainsExcludedValue(
          FORM_NOT_LISTED_VALUE,
          field,
          formExcludedValues,
        );
      options = availableOrganisations;
      optionCountOverride = options.length + (notListedAvailable ? 1 : 0);
      loading = orgsLoading;
      error = orgsError;
      loaded = !orgsLoading && !orgsError;
      const parentId = field.organisation_group_parent_field_id;
      if (parentId) {
        const parentScope = field.organisation_group_parent_scope
          ?? field.organisation_group_parent_field_scope
          ?? 'row';
        const parentFields = parentScope === 'form'
          ? (rootAllFields || allFields)
          : allFields;
        const parent = resolveSavedFormField(parentFields, parentId);
        const parentValues = parentScope === 'form'
          ? (rootAllFormValues || allFormValues)
          : allFormValues;
        const parentValue = getSavedFormFieldValue(parentValues, parent);
        prerequisiteMissing = !parent
          || isRepeatableValueEmpty(parentValue)
          || parentValue === FORM_NO_RELATIONSHIP_VALUE
          || parentValue === FORM_NOT_LISTED_VALUE;
      }
      if (!formSlug && !formId) prerequisiteMissing = true;
    } else if (field.type === 'organisation_group_dropdown') {
      options = organisationGroupOptions;
      loading = organisationGroupsLoading;
      error = organisationGroupsError;
      loaded = !organisationGroupsLoading && !organisationGroupsError;
      if (!formSlug && !formId) prerequisiteMissing = true;
    } else if (field.type === 'relationship_dropdown') {
      options = relationshipOptions;
      loading = relationshipOptionsLoading;
      error = relationshipOptionsError;
      loaded = relationshipOptionsLoaded;
      if (usesRowOptionSource) {
        prerequisiteMissing = !relationshipDependenciesReady
          || (!isDistinctRowSource(field) && !relationshipParentValue);
      } else {
        prerequisiteMissing = !field.parent_field_id
          || isRepeatableValueEmpty(relationshipParentValue)
          || relationshipParentValue === FORM_NO_RELATIONSHIP_VALUE;
      }
      if (!formSlug) prerequisiteMissing = true;
    } else if (field.type === 'category_dropdown') {
      options = categoryDropdownOptions;
      loading = categoriesLoading;
    } else if (field.type === 'category_multiselect') {
      options = categoryMultiselectAllowedValues;
      loading = categoriesLoading;
    } else if (
      field.type === 'custom_field'
      && ['checkbox', 'picklist', 'radio'].includes(customFieldDef?.field_type)
    ) {
      options = customFieldOptions;
      loading = customFieldLoading;
      prerequisiteMissing = !field.custom_field_id;
    } else if (
      field.type === 'custom_field'
      && ['country', 'countries'].includes(customFieldDef?.field_type)
    ) {
      options = customCountryOptions;
      loading = customFieldLoading;
      prerequisiteMissing = !field.custom_field_id;
    } else if (['dropdown', 'select', 'radio', 'checkbox'].includes(field.type)) {
      options = staticOptions;
    } else {
      return repeatableAvailabilityState({ support });
    }

    return repeatableAvailabilityState({
      support,
      loading,
      error,
      prerequisiteMissing,
      loaded,
      optionCount: optionCountOverride ?? options.length,
    });
  }, [
    allFields,
    allFormValues,
    categoriesLoading,
    categoryDropdownOptions,
    categoryMultiselectAllowedValues,
    customFieldDef?.field_type,
    customFieldLoading,
    customFieldOptions,
    customCountryOptions,
    field,
    formId,
    formSlug,
    getSavedFormFieldValue,
    isDistinctRowSource,
    onRepeatableAvailabilityChange,
    repeatableAvailabilitySupport,
    organisationGroupOptions,
    organisationGroupsError,
    organisationGroupsLoading,
    organisationOptions,
    organisations,
    formExcludedValues,
    orgsError,
    orgsLoading,
    relationshipDependenciesReady,
    relationshipOptions,
    relationshipOptionsError,
    relationshipOptionsLoaded,
    relationshipOptionsLoading,
    relationshipParentValue,
    rootAllFields,
    rootAllFormValues,
    staticOptions,
    usesRowOptionSource,
  ]);

  useEffect(() => {
    if (!onRepeatableAvailabilityChange || !repeatableFirstColumnAvailability) return;
    onRepeatableAvailabilityChange(repeatableFirstColumnAvailability);
  }, [
    onRepeatableAvailabilityChange,
    repeatableFirstColumnAvailability,
  ]);

  useEffect(() => {
    if (preserveValueWhenUnavailable) return;
    if (!conditionalResolution.configured) return;
    let options;
    let loading = false;
    let getValue;
    let pruneOptions;
    if (['dropdown', 'select', 'radio', 'checkbox'].includes(field.type)) {
      options = staticOptions;
      getValue = staticOptionValue;
      if (otherAllowedByConditional) {
        pruneOptions = { allowOther: true, allOptions: field.options || [] };
      }
    } else if (field.type === 'image_buttons') {
      options = imageButtonOptions;
      getValue = option => option.value;
    } else if (field.type === 'organisation_dropdown') {
      options = organisationOptions;
      getValue = option => option.id;
      loading = orgsLoading;
    } else if (field.type === 'organisation_group_dropdown') {
      if (isFieldDisabled || availabilityProbe || !organisationGroupsLoaded || organisationGroupsError) return;
      options = organisationGroupOptions;
      getValue = option => option.id;
      loading = organisationGroupsLoading;
    } else if (field.type === 'relationship_dropdown') {
      options = relationshipOptions;
      getValue = option => option.id;
      loading = relationshipOptionsLoading || (!relationshipOptionsLoaded && !!relationshipParentValue);
    } else if (field.type === 'country' || field.type === 'countries') {
      options = availableCountryNotListedLabel
        ? [{ code: FORM_NOT_LISTED_VALUE, name: availableCountryNotListedLabel }, ...availableCountryOptions]
        : availableCountryOptions;
      getValue = option => [option.code, option.name];
    } else if (field.type === 'category_dropdown') {
      options = categoryDropdownOptions;
      loading = categoriesLoading;
    } else if (field.type === 'category_multiselect') {
      options = categoryMultiselectAllowedValues;
      loading = categoriesLoading;
    } else if (field.type === 'custom_field' && ['checkbox', 'picklist', 'radio'].includes(customFieldDef?.field_type)) {
      options = customFieldOptions;
      getValue = option => option?.value ?? option?.label ?? option;
      loading = customFieldLoading;
    } else if (field.type === 'custom_field' && ['country', 'countries'].includes(customFieldDef?.field_type)) {
      options = customCountryOptions;
      getValue = option => [option.code, option.name];
      loading = customFieldLoading;
    } else {
      return;
    }
    if (loading) return;
    const next = removeInvalidConditionalValue(value, options, getValue, pruneOptions);
    if (next !== value) onChange(next);
  }, [
    field.type, field.options, value, staticOptions, otherAllowedByConditional, imageButtonOptions, organisationOptions, orgsLoading,
    organisationGroupOptions, organisationGroupsLoading, organisationGroupsLoaded, organisationGroupsError,
    isFieldDisabled, availabilityProbe,
    relationshipOptions, relationshipOptionsLoading, relationshipOptionsLoaded,
    relationshipParentValue, availableCountryOptions, availableCountryNotListedLabel, onChange,
    categoryDropdownOptions, categoryMultiselectAllowedValues, categoriesLoading,
    customFieldDef?.field_type, customFieldOptions, customCountryOptions, customFieldLoading,
    preserveValueWhenUnavailable,
  ]);

  // Auto-populate user fields
  useEffect(() => {
    if (!memberInfo) return;
    
    let autoValue = null;
    switch (field.type) {
      case 'user_name':
        autoValue = `${memberInfo.first_name || ''} ${memberInfo.last_name || ''}`.trim();
        break;
      case 'user_email':
        autoValue = memberInfo.email || '';
        break;
      case 'user_organization':
        autoValue = organizationInfo?.name || '';
        break;
      case 'user_job_title':
        autoValue = memberInfo.job_title || '';
        break;
    }
    
    if (autoValue && !value) {
      onChange(autoValue);
    }
    // Parent initialization can replace the answer map after this child effect
    // runs. Observe its current writer as well, so an erased initial value is
    // retried on that render even when it remains undefined across commits.
  }, [field.type, field.id, memberInfo?.id, memberInfo?.first_name, memberInfo?.last_name, memberInfo?.email, memberInfo?.job_title, organizationInfo?.name, value, onChange]);

  // Re-hydrate "Other" UI state from initial, prefilled, or externally updated values
  useEffect(() => {
    if (!field.allow_other || (conditionalResolution.configured && !otherAllowedByConditional)) {
      lastTypedOtherValueRef.current = null;
      activeCheckboxOtherRef.current = null;
      if (showOtherInput) setShowOtherInput(false);
      if (otherValue !== '') setOtherValue('');
      return;
    }
    if (['dropdown', 'select', 'radio'].includes(field.type)) {
      if (showOtherInput && lastTypedOtherValueRef.current !== null && value === lastTypedOtherValueRef.current) {
        return;
      }
      if (typeof value === 'string' && value !== '') {
        if (!staticKnownOptionValues.has(value)) {
          lastTypedOtherValueRef.current = null;
          if (!showOtherInput) setShowOtherInput(true);
          if (otherValue !== value) setOtherValue(value);
        } else {
          lastTypedOtherValueRef.current = null;
          if (showOtherInput) setShowOtherInput(false);
          if (otherValue !== '') setOtherValue('');
        }
      } else if (!value && otherValue !== '') {
        lastTypedOtherValueRef.current = null;
        setOtherValue('');
        setShowOtherInput(false);
      }
    } else if (field.type === 'checkbox') {
      const selected = Array.isArray(value) ? value : [];
      const activeOther = activeCheckboxOtherRef.current;
      if (showOtherInput && activeOther !== null && selected.includes(activeOther)) {
        return;
      }
      if (showOtherInput && activeOther === null && otherValue.trim() !== '' && selected.includes(otherValue)) {
        return;
      }
      const customVal = selected.find(
        v => typeof v === 'string' && v.trim() !== '' && !staticKnownOptionValues.has(v),
      );
      if (customVal !== undefined) {
        activeCheckboxOtherRef.current = customVal;
        if (!showOtherInput) setShowOtherInput(true);
        if (otherValue !== customVal) setOtherValue(customVal);
      } else if (otherValue.trim() !== '') {
        activeCheckboxOtherRef.current = null;
        setOtherValue('');
        setShowOtherInput(false);
      }
    }
  }, [field.type, field.allow_other, value, staticKnownOptionValues, conditionalResolution.configured, otherAllowedByConditional]);

  useEffect(() => {
    if (field.type === 'custom_field' && customFieldDef?.field_type === 'boolean' && value === undefined) {
      onChange(false);
    }
  }, [field.type, customFieldDef?.field_type]);


  // Revalidate email domain when dependencies change
  useEffect(() => {
    if (field.type === 'email') {
      validateEmailDomain(value);
    }
  }, [field.validate_org_domain, organizationInfo?.verified_domains, organizationInfo?.name, value, field.type, selectedOrgGuestAccess?.accepts_guests, selectedOrgGuestAccess?.enforced, selectedOrgGuestAccess?.unlimited, selectedOrgGuestAccess?.default_period_days]);

  const renderRepeatableRows = () => (
    <RepeatableRowsField
      field={field}
      value={value}
      onChange={onChange}
      disabled={disabled || field.read_only || field.display_only}
      locked={field.locked || inheritedFieldLock}
      onValidityChange={onValidityChange}
      memberInfo={memberInfo}
      organizationInfo={organizationInfo}
      selectedOrgGuestAccess={selectedOrgGuestAccess}
      formId={formId}
      formSlug={formSlug}
      formMemberRoleId={formMemberRoleId}
      communicationMemberContext={communicationMemberContext}
      communicationAccess={communicationAccess}
      communicationEligibilityError={communicationEligibilityError}
      communicationEligibilityReady={communicationEligibilityReady}
      groupInitialSelectionReady={groupInitialSelectionReady}
      prefillData={prefillData}
      membershipFeeQuote={membershipFeeQuote}
      membershipPaymentMemberId={membershipPaymentMemberId}
      notListedDisplayLabel={notListedDisplayLabel}
      rootAllFields={allFields}
      rootAllFormValues={allFormValues}
      hiddenFieldIds={hiddenFieldIds}
      parentHidden={parentHidden || (
        hiddenFieldIds instanceof Set
          ? hiddenFieldIds.has(field.id)
          : Array.isArray(hiddenFieldIds) && hiddenFieldIds.includes(field.id)
      )}
      currentSetOptionLabels={currentSetOptionLabels}
      currentSetExistingBlankFieldsByRow={currentSetExistingBlankFieldsByRow}
      availabilityProbe={availabilityProbe}
      onVisibilityChange={(hidden, status) => {
        setRepeatableContainerHidden(previous => previous === hidden ? previous : hidden);
        onRepeatableVisibilityChange?.(field.id, hidden, status);
      }}
    />
  );

  const renderField = () => {
    // Handle auto-populated user fields
    if (['user_name', 'user_email', 'user_organization', 'user_job_title'].includes(field.type)) {
      // If user is logged in, show as read-only auto-populated field
      if (memberInfo) {
        return (
          <Input
            type="text"
            value={value || ''}
            readOnly
            className="bg-slate-50 cursor-not-allowed"
            placeholder={field.placeholder || 'Auto-populated from your profile'}
          />
        );
      }
      // If no user is logged in, allow manual input based on field type
      const inputType = field.type === 'user_email' ? 'email' : 'text';
      const placeholder = field.placeholder || (
        field.type === 'user_name' ? 'Enter your name' :
        field.type === 'user_email' ? 'Enter your email' :
        field.type === 'user_organization' ? 'Enter your organisation' :
        field.type === 'user_job_title' ? 'Enter your job title' : ''
      );
      return (
        <Input
          type={inputType}
          value={value || ''}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          required={field.required}
          disabled={isFieldDisabled}
          className={isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''}
        />
      );
    }

    // The canonical field type remains in the switch below. Older saved forms
    // can use either shared alias and must receive the same row renderer.
    if (field.type !== 'repeatable_rows' && isRepeatableRowField(field)) {
      return renderRepeatableRows();
    }

    switch (field.type) {
      case 'text':
        return (
          <Input
            type="text"
            value={value || ''}
            onChange={(e) => onChange(e.target.value)}
            placeholder={field.placeholder}
            required={field.required}
            disabled={isFieldDisabled}
            autoFocus={autoFocus}
            className={isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''}
          />
        );

      case 'address_lookup':
        return (
          <AddressLookupField
            field={field}
            value={value}
            onChange={onChange}
            disabled={isFieldDisabled}
            formId={formId}
            formSlug={formSlug}
            manualOnly={resolveAddressManualOnly(field, allFields, allFormValues)}
          />
        );

      case 'url':
        return (
          <div className="space-y-1">
            <Input
              type="url"
              value={value || ''}
              onChange={(e) => onChange(e.target.value)}
              onBlur={(e) => validateUrlFormat(e.target.value)}
              placeholder={field.placeholder || 'https://example.com'}
              required={field.required}
              disabled={isFieldDisabled}
              autoFocus={autoFocus}
              className={`${isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''} ${urlFormatError ? 'border-warning/50' : ''}`}
              data-testid={`input-url-${field.id}`}
            />
            {urlFormatError && (
              <p className="text-xs text-warning" data-testid={`error-url-format-${field.id}`}>
                {urlFormatError}
              </p>
            )}
          </div>
        );

      case 'email':
        return (
          <div className="space-y-1">
            <Input
              type="email"
              value={value || ''}
              onChange={(e) => {
                onChange(e.target.value);
                validateEmailDomain(e.target.value);
              }}
              onBlur={(e) => {
                validateEmailFormat(e.target.value);
                validateEmailDomain(e.target.value);
              }}
              placeholder={field.placeholder}
              required={field.required}
              disabled={isFieldDisabled}
              autoFocus={autoFocus}
              className={`${isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''} ${domainError || emailFormatError ? 'border-warning/50' : ''}`}
              data-testid={`input-email-${field.id}`}
            />
            {emailFormatError && (
              <p className="text-xs text-warning" data-testid={`error-email-format-${field.id}`}>
                {emailFormatError}
              </p>
            )}
            {domainError && (
              <p className="text-xs text-warning" data-testid={`error-domain-${field.id}`}>
                {domainError}
              </p>
            )}
            {!domainError && domainInfoMessage && (
              <p className="text-xs text-slate-600" data-testid={`info-domain-guest-${field.id}`}>
                {domainInfoMessage}
              </p>
            )}
          </div>
        );

      case 'score': {
        // Survey Score / Rating field (Task #3330). Question number is its
        // position among the survey's question fields (display-only).
        let questionNumber = null;
        if (Array.isArray(allFields) && allFields.length > 0) {
          const questionFields = allFields.filter(f => !['instructions', 'image'].includes(f.type));
          const idx = questionFields.findIndex(f => f.id === field.id);
          if (idx >= 0) questionNumber = idx + 1;
        }
        return (
          <ScoreField
            field={field}
            value={value}
            onChange={onChange}
            disabled={isFieldDisabled}
            questionNumber={field.show_question_number ? questionNumber : null}
          />
        );
      }

      case 'tel':
      case 'number':
        return (
          <Input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            value={value || ''}
            onChange={(e) => {
              const numericValue = e.target.value.replace(/[^0-9]/g, '');
              onChange(numericValue);
            }}
            placeholder={field.placeholder}
            required={field.required}
            disabled={isFieldDisabled}
            autoFocus={autoFocus}
            className={isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''}
          />
        );

      case 'percentage':
        return (
          <div className="relative">
            <Input
              type="text"
              inputMode="decimal"
              value={value || ''}
              onChange={(e) => {
                const val = e.target.value.replace(/[^0-9.]/g, '');
                const parts = val.split('.');
                const sanitized = parts.length > 2 ? parts[0] + '.' + parts.slice(1).join('') : val;
                onChange(sanitized);
              }}
              placeholder={field.placeholder || '0'}
              required={field.required}
              disabled={isFieldDisabled}
              autoFocus={autoFocus}
              className={`pr-8 ${isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''}`}
              data-testid={`input-percentage-${field.id}`}
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground">%</span>
          </div>
        );

      case 'currency': {
        // Currency field (Task #3480): decimal input with configurable symbol
        // adornment; values sanitize to at most 2 decimal places.
        const currencySymbol = field.currency_symbol || '£';
        return (
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" data-testid={`symbol-currency-${field.id}`}>
              {currencySymbol}
            </span>
            <Input
              type="text"
              inputMode="decimal"
              value={value || ''}
              onChange={(e) => {
                let val = e.target.value.replace(/[^0-9.]/g, '');
                const parts = val.split('.');
                if (parts.length > 2) val = parts[0] + '.' + parts.slice(1).join('');
                const [intPart, decPart] = val.split('.');
                if (decPart !== undefined) val = intPart + '.' + decPart.slice(0, 2);
                onChange(val);
              }}
              placeholder={field.placeholder || '0.00'}
              required={field.required}
              disabled={isFieldDisabled}
              autoFocus={autoFocus}
              style={{ paddingLeft: `${Math.max(2, 1.25 + currencySymbol.length * 0.6)}rem` }}
              className={isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''}
              data-testid={`input-currency-${field.id}`}
            />
          </div>
        );
      }

      case 'textarea': {
        const isWordLimit = field.limit_type === 'words';
        const maxLimit = field.max_characters;
        const textVal = value || '';
        const currentCount = isWordLimit
          ? (textVal.trim() === '' ? 0 : textVal.trim().split(/\s+/).length)
          : textVal.length;
        const isOverLimit = maxLimit && currentCount > maxLimit;
        return (
          <div className="space-y-1">
            <Textarea
              value={textVal}
              onChange={(e) => onChange(e.target.value)}
              placeholder={field.placeholder}
              required={field.required}
              disabled={isFieldDisabled}
              autoFocus={autoFocus}
              maxLength={(!isWordLimit && maxLimit) ? maxLimit : undefined}
              className={`${isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''} ${isOverLimit ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
              rows={5}
            />
            {maxLimit && (
              <p className={`text-xs text-right ${isOverLimit ? 'text-red-500 font-medium' : 'text-slate-400'}`}>
                {currentCount} / {maxLimit}{isWordLimit ? ' words' : ''}
              </p>
            )}
          </div>
        );
      }

      case 'date':
        if (isRepeatableDate) {
          return (
            <RepeatableDateInput
              field={field}
              value={value}
              onChange={onChange}
              disabled={isFieldDisabled}
              dateElementId={dateElementId}
              validationError={dateValidationError}
              now={futureDateNow}
            />
          );
        }
        return (
          <div className="space-y-1">
            <Input
              id={`input-date-${dateElementId}`}
              type="date"
              value={value || ''}
              min={futureDateMinimum}
              onChange={(e) => onChange(e.target.value)}
              required={field.required}
              disabled={isFieldDisabled}
              aria-invalid={dateValidationError ? 'true' : undefined}
              aria-describedby={[
                isFutureOnlyDate ? `help-date-${dateElementId}` : null,
                dateValidationError ? `error-date-${dateElementId}` : null,
              ].filter(Boolean).join(' ') || undefined}
              className={`${isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''} ${dateValidationError ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
              data-testid={`input-date-${dateElementId}`}
            />
            {isFutureOnlyDate && (
              <p id={`help-date-${dateElementId}`} className="text-xs text-slate-500">
                Choose a date from tomorrow onwards (UTC).
              </p>
            )}
            {dateValidationError && (
              <p
                id={`error-date-${dateElementId}`}
                className="text-sm text-red-600"
                role="alert"
                aria-live="polite"
                data-testid={`error-date-${dateElementId}`}
              >
                {dateValidationError}
              </p>
            )}
          </div>
        );

      case 'time':
        return (
          <Input
            type="time"
            value={value || ''}
            onChange={(e) => onChange(e.target.value)}
            required={field.required}
            disabled={isFieldDisabled}
            className={isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''}
          />
        );

      case 'boolean':
        const booleanValue = value !== undefined && value !== null 
          ? (value === true || (typeof value === 'string' && value.trim().toLowerCase() === 'true'))
          : (field.default_value === true);
        return (
          <div className="flex items-center space-x-3">
            <Switch
              id={field.id}
              checked={booleanValue}
              onCheckedChange={(checked) => onChange(checked)}
              disabled={isFieldDisabled}
              data-testid={`switch-boolean-${field.id}`}
            />
            <Label 
              htmlFor={field.id} 
              className={`font-normal cursor-pointer ${isFieldDisabled ? 'text-slate-400' : ''}`}
            >
              {booleanValue ? 'Yes' : 'No'}
            </Label>
          </div>
        );

      case 'terms_conditions':
        const tcValue = value !== undefined && value !== null 
          ? (value === true || value === 'true')
          : false;
        return (
          <div className="space-y-2">
            <div className="flex items-center space-x-3">
              <Switch
                id={field.id}
                checked={tcValue}
                onCheckedChange={(checked) => onChange(checked)}
                disabled={isFieldDisabled}
                data-testid={`switch-terms-${field.id}`}
              />
              <Label 
                htmlFor={field.id} 
                className={`font-normal cursor-pointer ${isFieldDisabled ? 'text-slate-400' : ''}`}
              >
                I accept the Terms & Conditions
              </Label>
            </div>
            {field.terms_url && (
              <a 
                href={field.terms_url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-blue-600 hover:text-blue-800 hover:underline inline-block"
                data-testid={`link-terms-${field.id}`}
              >
                {field.terms_link_text || 'View Terms & Conditions'}
              </a>
            )}
          </div>
        );

      case 'dropdown':
      case 'select': {
        const effectiveStaticOptions = staticOptions.filter(option => repeatableOptionIsAvailable(staticOptionValue(option)));
        const otherChoiceAvailable = otherAllowedByConditional && repeatableOptionIsAvailable('other');
        const noRemainingStaticOptions = staticOptions.length > 0
          && effectiveStaticOptions.length === 0
          && !otherChoiceAvailable;
        return (
          <div className="space-y-2">
            <Select 
              value={showOtherInput ? 'other' : (value || '')} 
              onValueChange={(val) => {
                if (isFieldDisabled) return;
                if (val === 'other') {
                  lastTypedOtherValueRef.current = '';
                  setShowOtherInput(true);
                  onChange('');
                } else {
                  lastTypedOtherValueRef.current = null;
                  setShowOtherInput(false);
                  setOtherValue('');
                  onChange(val);
                }
              }}
              disabled={isFieldDisabled || noRemainingStaticOptions}
            >
              <SelectTrigger className={isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''}>
                <SelectValue placeholder={noRemainingStaticOptions
                  ? 'All available choices are already used in another row'
                  : (field.placeholder || 'Select an option')} />
              </SelectTrigger>
              <SelectContent side="bottom">
                {effectiveStaticOptions.map((option, index) => (
                  <SelectItem key={index} value={staticOptionValue(option)}>
                    {staticOptionLabel(option)}
                  </SelectItem>
                ))}
                {otherChoiceAvailable && (
                  <SelectItem value="other">Other</SelectItem>
                )}
              </SelectContent>
            </Select>
            {showOtherInput && (
              <Input
                type="text"
                value={otherValue}
                disabled={isFieldDisabled}
                onChange={(e) => {
                  if (isFieldDisabled) return;
                  lastTypedOtherValueRef.current = e.target.value;
                  setOtherValue(e.target.value);
                  onChange(e.target.value);
                }}
                placeholder="Please specify..."
                className="mt-2"
              />
            )}
          </div>
        );
      }

      case 'radio': {
        const effectiveStaticOptions = staticOptions.filter(option => repeatableOptionIsAvailable(staticOptionValue(option)));
        const otherChoiceAvailable = otherAllowedByConditional && repeatableOptionIsAvailable('other');
        return (
          <div className="space-y-2">
            <RadioGroup
              value={showOtherInput ? 'other' : (value || '')}
              onValueChange={(val) => {
                if (isFieldDisabled) return;
                if (val === 'other') {
                  lastTypedOtherValueRef.current = '';
                  setShowOtherInput(true);
                  onChange('');
                } else {
                  lastTypedOtherValueRef.current = null;
                  setShowOtherInput(false);
                  setOtherValue('');
                  onChange(val);
                }
              }}
              disabled={isFieldDisabled}
            >
              {effectiveStaticOptions.map((option, index) => (
                <div key={index} className="flex items-center space-x-2">
                  <RadioGroupItem value={staticOptionValue(option)} id={`${field.id}-${index}`} />
                  <Label htmlFor={`${field.id}-${index}`} className="font-normal">
                    {staticOptionLabel(option)}
                  </Label>
                </div>
              ))}
              {otherChoiceAvailable && (
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="other" id={`${field.id}-other`} />
                  <Label htmlFor={`${field.id}-other`} className="font-normal">
                    Other
                  </Label>
                </div>
              )}
            </RadioGroup>
            {showOtherInput && (
              <Input
                type="text"
                value={otherValue}
                disabled={isFieldDisabled}
                onChange={(e) => {
                  if (isFieldDisabled) return;
                  lastTypedOtherValueRef.current = e.target.value;
                  setOtherValue(e.target.value);
                  onChange(e.target.value);
                }}
                placeholder="Please specify..."
                className="mt-2"
              />
            )}
          </div>
        );
      }

      case 'checkbox': {
        const checkboxSelectedValues = Array.isArray(value) ? value : [];
        const checkboxMinSelections = field.min_selections;
        const checkboxMaxSelections = field.max_selections;
        const checkboxHasMin = checkboxMinSelections != null && checkboxMinSelections > 0;
        const checkboxHasMax = checkboxMaxSelections != null && checkboxMaxSelections > 0;
        const effectiveStaticOptions = staticOptions.filter(option => repeatableOptionIsAvailable(staticOptionValue(option)));
        const otherChoiceAvailable = otherAllowedByConditional && repeatableOptionIsAvailable('other');
        const stripActiveOther = (arr) => {
          const activeOther = activeCheckboxOtherRef.current;
          if (activeOther !== null) {
            const idx = arr.lastIndexOf(activeOther);
            if (idx !== -1) {
              return [...arr.slice(0, idx), ...arr.slice(idx + 1)];
            }
          }
          return arr.filter(v => staticKnownOptionValues.has(v));
        };
        const knownSelectedWithoutOther = stripActiveOther(checkboxSelectedValues);
        const hasActiveOtherInArray = activeCheckboxOtherRef.current !== null
          && checkboxSelectedValues.includes(activeCheckboxOtherRef.current);
        const hasCustomValueInArray = hasActiveOtherInArray || checkboxSelectedValues.some(
          v => typeof v === 'string' && v.trim() !== '' && !staticKnownOptionValues.has(v),
        );
        const isOtherChecked = showOtherInput || hasCustomValueInArray;
        const effectiveSelectionCount = checkboxSelectedValues.length + (isOtherChecked && !hasCustomValueInArray ? 1 : 0);
        const checkboxIsMaxReached = checkboxHasMax && effectiveSelectionCount >= checkboxMaxSelections;
        const isOtherDisabled = isFieldDisabled || (checkboxIsMaxReached && !isOtherChecked);

        // Build help text
        let checkboxHelpText = '';
        if (checkboxHasMin && checkboxHasMax) {
          if (checkboxMinSelections === checkboxMaxSelections) {
            checkboxHelpText = `Please select exactly ${checkboxMinSelections} option${checkboxMinSelections > 1 ? 's' : ''}`;
          } else {
            checkboxHelpText = `Please select between ${checkboxMinSelections} and ${checkboxMaxSelections} options`;
          }
        } else if (checkboxHasMin) {
          checkboxHelpText = `Please select at least ${checkboxMinSelections} option${checkboxMinSelections > 1 ? 's' : ''}`;
        } else if (checkboxHasMax) {
          checkboxHelpText = `Please select up to ${checkboxMaxSelections} option${checkboxMaxSelections > 1 ? 's' : ''}`;
        }

        return (
          <div className="space-y-2">
            {(checkboxHasMin || checkboxHasMax) && (
              <p className="text-xs text-slate-500">
                {checkboxHelpText} ({checkboxSelectedValues.length} selected)
              </p>
            )}
            <div className="space-y-2 p-3 bg-slate-50 rounded-lg border">
              {effectiveStaticOptions.map((option, index) => {
                const optionValue = staticOptionValue(option);
                const isChecked = knownSelectedWithoutOther.includes(optionValue);
                const isOptionDisabled = isFieldDisabled || (checkboxIsMaxReached && !isChecked);
                return (
                  <div key={index} className="flex items-center space-x-2">
                    <Checkbox
                      id={`${field.id}-${index}`}
                      checked={isChecked}
                      disabled={isOptionDisabled}
                      onCheckedChange={(checked) => {
                        if (isOptionDisabled) return;
                        if (checked) {
                          if (checkboxHasMax && effectiveSelectionCount >= checkboxMaxSelections) return;
                          if (activeCheckboxOtherRef.current === optionValue) {
                            activeCheckboxOtherRef.current = null;
                            onChange(checkboxSelectedValues);
                          } else {
                            onChange([...checkboxSelectedValues, optionValue]);
                          }
                        } else {
                          const nextKnown = knownSelectedWithoutOther.filter(v => v !== optionValue);
                          const activeOther = activeCheckboxOtherRef.current;
                          onChange(activeOther !== null ? [...nextKnown, activeOther] : nextKnown);
                        }
                      }}
                    />
                    <Label
                      htmlFor={`${field.id}-${index}`}
                      className={`font-normal cursor-pointer ${isOptionDisabled && !isChecked ? 'text-slate-400' : ''}`}
                    >
                      {staticOptionLabel(option)}
                    </Label>
                  </div>
                );
              })}
              {otherChoiceAvailable && (
                <div className="space-y-2">
                  <div className="flex items-center space-x-2">
                    <Checkbox
                      id={`${field.id}-other`}
                      checked={isOtherChecked}
                      disabled={isOtherDisabled}
                      onCheckedChange={(checked) => {
                        if (isOtherDisabled) return;
                        if (checked) {
                          if (checkboxHasMax && effectiveSelectionCount >= checkboxMaxSelections) return;
                          setShowOtherInput(true);
                        } else {
                          const next = stripActiveOther(checkboxSelectedValues);
                          activeCheckboxOtherRef.current = null;
                          setShowOtherInput(false);
                          setOtherValue('');
                          if (next.length !== checkboxSelectedValues.length) {
                            onChange(next);
                          }
                        }
                      }}
                    />
                    <Label
                      htmlFor={`${field.id}-other`}
                      className={`font-normal cursor-pointer ${isOtherDisabled && !isOtherChecked ? 'text-slate-400' : ''}`}
                    >
                      Other
                    </Label>
                  </div>
                  {isOtherChecked && (
                    <Input
                      type="text"
                      value={otherValue}
                      disabled={isFieldDisabled}
                      onChange={(e) => {
                        if (isFieldDisabled) return;
                        const nextText = e.target.value;
                        setOtherValue(nextText);
                        const baseSelected = stripActiveOther(checkboxSelectedValues);
                        if (nextText.trim() !== '') {
                          if (checkboxHasMax && baseSelected.length >= checkboxMaxSelections && !baseSelected.includes(nextText)) {
                            return;
                          }
                          if (baseSelected.includes(nextText)) {
                            activeCheckboxOtherRef.current = null;
                            onChange(baseSelected);
                          } else {
                            activeCheckboxOtherRef.current = nextText;
                            onChange([...baseSelected, nextText]);
                          }
                        } else {
                          activeCheckboxOtherRef.current = null;
                          onChange(baseSelected);
                        }
                      }}
                      placeholder="Please specify..."
                      className="mt-2"
                    />
                  )}
                </div>
              )}
            </div>
          </div>
        );
      }

      case 'file':
        return (
          <CustomFieldFileUpload
            fieldId={dateElementId}
            formId={formId}
            value={value}
            onChange={onChange}
            onUploadStateChange={uploading => {
              onFileUploadStateChange?.(uploading);
              onValidityChange?.(field.id, !uploading);
            }}
            allowedTypes={field.allowed_file_types || []}
            publicAccess={field.public_access === true}
            disabled={isFieldDisabled}
            label={field.label || "Upload File"}
          />
        );

      case 'organisation_dropdown':
        if (!formSlug && !formId) {
          return <p className="text-sm text-slate-500">Organisation options require a persisted form.</p>;
        }
        if (orgsLoading) {
          return (
            <div className="flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading organisations...
            </div>
          );
        }
        const effectiveOrganisationOptions = organisationOptions.filter(
          org => repeatableOptionIsAvailable(org.id),
        );
        if (effectiveOrganisationOptions.length === 0) {
          return <p className="text-sm text-slate-500">
            {conditionalResolution.configured && !conditionalResolution.matchedRule
              ? 'No organisations are available until a conditional rule matches.'
              : organisationOptions.length > 0
                ? 'All available organisations are already used in another row.'
              : 'No organisations are available.'}
          </p>;
        }
        // Find current org name for display (value stores ID)
        const selectedOrg = organisationOptions.find(org => org.id === value);
        return (
          <Select value={value || ''} onValueChange={isFieldDisabled ? undefined : onChange} disabled={isFieldDisabled}>
            <SelectTrigger data-testid={`select-organisation-${field.id}`} className={isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''}>
              <SelectValue placeholder={field.placeholder || 'Select an organisation'}>
                {selectedOrg?.name}
              </SelectValue>
            </SelectTrigger>
            <SelectContent side="bottom">
              {effectiveOrganisationOptions.map((org) => (
                <SelectItem key={org.id} value={org.id} data-testid={`option-organisation-${org.id}`}>
                  {org.name}<SampleBadge record={org} />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        );

      case 'organisation_group_dropdown': {
        if (!formSlug && !formId) {
          return <p className="text-sm text-slate-500">Organisation group options require a persisted form.</p>;
        }
        if (organisationGroupsLoading) {
          return (
            <div className="flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading organisation groups...
            </div>
          );
        }
        if (organisationGroupsError) {
          return <p role="alert" className="text-sm text-red-600">Unable to load organisation groups. Please try again.</p>;
        }
        const effectiveOrganisationGroupOptions = organisationGroupOptions.filter(
          group => repeatableOptionIsAvailable(group.id),
        );
        if (effectiveOrganisationGroupOptions.length === 0) {
          return <p className="text-sm text-slate-500">
            {conditionalResolution.configured && !conditionalResolution.matchedRule
              ? 'No organisation groups are available until a conditional rule matches.'
              : organisationGroupOptions.length > 0
                ? 'All available organisation groups are already used in another row.'
              : 'No organisation groups are available.'}
          </p>;
        }
        const selectedGroup = organisationGroupOptions.find(group => group.id === value);
        return (
          <Select value={value || ''} onValueChange={isFieldDisabled ? undefined : onChange} disabled={isFieldDisabled}>
            <SelectTrigger data-testid={`select-organisation-group-${field.id}`} className={isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''}>
              <SelectValue placeholder={field.placeholder || 'Select an organisation group'}>
                {selectedGroup?.name}
              </SelectValue>
            </SelectTrigger>
            <SelectContent side="bottom">
              {effectiveOrganisationGroupOptions.map(group => (
                <SelectItem key={group.id} value={group.id} data-testid={`option-organisation-group-${group.id}`}>
                  {group.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      }

      case 'relationship_dropdown': {
        const effectiveRelationshipOptions = relationshipOptions.filter(
          option => repeatableOptionIsAvailable(option.id),
        );
        const relationshipIsMultiple = isRelationshipMultiSelect(field);
        const selectedValues = normalizeRelationshipSelection(field, relationshipCurrentValue);
        const selectedArray = relationshipIsMultiple ? selectedValues : [selectedValues].filter(Boolean);
        const selectedOptions = selectedArray
          .map(selected => effectiveRelationshipOptions.find(option => String(option.id) === String(selected)))
          .filter(Boolean);
        const selectionPills = resolveRelationshipSelectionPills({
          field,
          value: selectedArray,
          options: relationshipOptions,
          notListedText,
        });
        const missingConfiguration = !formSlug || (
          hasRowOptionSource
            ? (!field.option_source?.custom_object_id
              || !field.option_source?.primary_display_field_id
              || (isDistinctRowSource(field) && (!field.option_source?.value_field_id
                || !field.parent_field_id || !field.relationship_definition_id)))
            : (!field.parent_field_id || !field.relationship_definition_id)
        );
        const requiresRelationshipParent = !usesRowOptionSource || isDistinctRowSource(field);
        const canChooseNotListed = effectiveRelationshipOptions.some(option => option.id === FORM_NOT_LISTED_VALUE);
        const relationshipDisabled = isFieldDisabled || missingConfiguration
          || !relationshipDependenciesReady
          || (requiresRelationshipParent && !relationshipParentValue && !canChooseNotListed)
          || relationshipOptionsLoading || relationshipOptionsError || effectiveRelationshipOptions.length === 0;
        let placeholder = field.placeholder || 'Select an option';
        if (missingConfiguration) placeholder = 'This field is not configured';
        else if (!relationshipDependenciesReady) placeholder = 'Select the previous column first';
        else if (requiresRelationshipParent && !relationshipParentValue && !canChooseNotListed) placeholder = 'Select a parent record first';
        else if (relationshipOptionsLoading) placeholder = 'Loading options…';
        else if (relationshipOptionsError) placeholder = 'Options could not be loaded';
        else if (relationshipResultIsEmpty) placeholder = formNoRelationshipLabel(field);
        else if (effectiveRelationshipOptions.length === 0) {
          placeholder = relationshipOptions.length > 0
            ? 'All available choices are already used in another row'
            : 'No related records available';
        }
        if (relationshipIsMultiple) {
          const summary = selectedArray.length === 0
            ? placeholder
            : selectedArray.length === 1
              ? selectionPills[0]?.label || '1 selected'
              : `${selectedArray.length} selected`;
          return (
            <div className="space-y-1">
              <Popover onOpenChange={open => { if (!open) setRelationshipSearch(''); }}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    id={field.id}
                    role="combobox"
                    aria-label={field.label || 'Select related records'}
                    disabled={relationshipDisabled}
                    className={cn("w-full justify-between font-normal", relationshipDisabled && 'bg-slate-100 cursor-not-allowed opacity-60')}
                    data-testid={`select-relationship-${field.id}`}
                  >
                    <span className={cn("truncate", selectedArray.length === 0 && "text-muted-foreground")}>{summary}</span>
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                  <Command>
                    <CommandInput
                      placeholder="Search related records…"
                      value={relationshipSearch}
                      onValueChange={setRelationshipSearch}
                    />
                    <CommandList>
                      <CommandEmpty>No related records found.</CommandEmpty>
                      <CommandGroup>
                        {selectedArray.length > 0 && (
                          <CommandItem onSelect={() => onChange([])} data-testid={`clear-relationship-${field.id}`}>
                            <X className="mr-2 h-4 w-4" /> Clear selection
                          </CommandItem>
                        )}
                        {effectiveRelationshipOptions.map(option => {
                          const checked = selectedArray.some(selected => String(selected) === String(option.id));
                          const next = toggleRelationshipSelection(field, selectedArray, option.id);
                          const available = checked || repeatableSelectionIsAvailable(next);
                          return (
                            <CommandItem
                              key={option.id}
                              value={`${option.label} ${option.id}`}
                              disabled={!available}
                              onSelect={() => available && onChange(next)}
                              data-testid={`option-relationship-${field.id}-${option.id}`}
                            >
                              <Check className={cn("mr-2 h-4 w-4", checked ? "opacity-100" : "opacity-0")} />
                              {option.label}
                            </CommandItem>
                          );
                        })}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
              {selectionPills.length > 0 && (
                <div
                  className="flex min-w-0 flex-wrap gap-1.5 pt-1"
                  role="list"
                  aria-label={`${field.label || 'Related records'} selected values`}
                  data-testid={`relationship-selection-pills-${field.id}`}
                >
                  {selectionPills.map((pill) => (
                    <span
                      key={String(pill.value)}
                      role="listitem"
                      className="max-w-full break-words rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-xs leading-5 text-slate-700"
                      data-testid={`relationship-selection-pill-${field.id}-${pill.value}`}
                    >
                      {pill.label}
                    </span>
                  ))}
                </div>
              )}
              {relationshipOptionsLoading && <p className="text-xs text-slate-500">Loading related records…</p>}
              {relationshipOptionsError && <div className="flex items-center gap-2 text-xs text-red-600">
                <span>Related records could not be loaded.</span>
                {!isAwardAmendment && <Button type="button" variant="outline" size="sm" onClick={() => retryRelationshipOptions()} data-testid={`retry-relationship-${field.id}`}>Retry</Button>}
              </div>}
              {relationshipResultIsEmpty && (
                <p className="text-xs text-slate-500" data-testid={`relationship-empty-message-${field.id}`}>
                  {formNoRelationshipLabel(field)}
                </p>
              )}
            </div>
          );
        }
        const selectedOption = selectedOptions[0];
        return (
          <div className="space-y-1">
            <Select
              value={relationshipCurrentValue || ''}
              onValueChange={relationshipDisabled ? undefined : onChange}
              disabled={relationshipDisabled}
            >
              <SelectTrigger
                id={field.id}
                data-testid={`select-relationship-${field.id}`}
                className={relationshipDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''}
              >
                <SelectValue placeholder={placeholder}>{selectedOption?.label}</SelectValue>
              </SelectTrigger>
              <SelectContent side="bottom">
                {effectiveRelationshipOptions.map((option) => (
                  <SelectItem key={option.id} value={option.id} data-testid={`option-relationship-${field.id}-${option.id}`}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {relationshipOptionsLoading && <p className="text-xs text-slate-500">Loading related records…</p>}
            {relationshipOptionsError && <div className="flex items-center gap-2 text-xs text-red-600">
              <span>Related records could not be loaded.</span>
              {!isAwardAmendment && <Button type="button" variant="outline" size="sm" onClick={() => retryRelationshipOptions()} data-testid={`retry-relationship-${field.id}`}>Retry</Button>}
            </div>}
            {relationshipResultIsEmpty && (
              <p className="text-xs text-slate-500" data-testid={`relationship-empty-message-${field.id}`}>
                {formNoRelationshipLabel(field)}
              </p>
            )}
          </div>
        );
      }

      case 'category_multiselect':
        if (categoriesLoading) {
          return (
            <div className="flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading categories...
            </div>
          );
        }
        
        // Filter categories based on field configuration
        // If allowed_category_ids is empty/undefined, show all categories
        const filteredCategories = field.allowed_category_ids?.length > 0
          ? categories.filter(cat => field.allowed_category_ids.includes(cat.id))
          : categories;
        
        // Extract all subcategory options from the filtered categories
        // Each category has a subcategories array of strings
        const allSubcategoryOptions = [];
        filteredCategories.forEach(category => {
          if (category.subcategories && Array.isArray(category.subcategories)) {
            category.subcategories.forEach(subcat => {
              if (categoryMultiselectAllowedValues.includes(subcat)
                  && repeatableOptionIsAvailable(subcat)) allSubcategoryOptions.push({
                categoryId: category.id,
                categoryName: category.name,
                subcategory: subcat
              });
            });
          }
        });
        
        const notListedLabel = categoryMultiselectAllowedValues.includes(FORM_NOT_LISTED_VALUE)
          && repeatableOptionIsAvailable(FORM_NOT_LISTED_VALUE)
          ? (notListedDisplayLabel || formNotListedChoiceLabel(field))
          : '';
        if (allSubcategoryOptions.length === 0 && !notListedLabel) {
          return (
            <p className="text-sm text-slate-500">
              {conditionalResolution.configured && !conditionalResolution.matchedRule
                ? 'No options are available until a conditional rule matches.'
                : 'No options available. Please add subcategories in Category Management.'}
            </p>
          );
        }
        
        // Min/max selection logic for category_multiselect
        const selectedValues = Array.isArray(value) ? value : [];
        const nextNotListedCategories = applyExclusiveFormNotListedSelection(selectedValues, FORM_NOT_LISTED_VALUE);
        const canToggleNotListedCategory = repeatableSelectionIsAvailable(nextNotListedCategories);
        const minSelections = field.min_selections;
        const maxSelections = field.max_selections;
        const hasMin = minSelections != null && minSelections > 0;
        const hasMax = maxSelections != null && maxSelections > 0;
        const isMaxReached = hasMax && selectedValues.length >= maxSelections;
        
        // Build help text
        let helpText = '';
        if (hasMin && hasMax) {
          if (minSelections === maxSelections) {
            helpText = `Please select exactly ${minSelections} option${minSelections > 1 ? 's' : ''}`;
          } else {
            helpText = `Please select between ${minSelections} and ${maxSelections} options`;
          }
        } else if (hasMin) {
          helpText = `Please select at least ${minSelections} option${minSelections > 1 ? 's' : ''}`;
        } else if (hasMax) {
          helpText = `Please select up to ${maxSelections} option${maxSelections > 1 ? 's' : ''}`;
        }
        
        // Group subcategories by category for display
        const groupedByCategory = filteredCategories.map(category => ({
          ...category,
          options: allSubcategoryOptions.filter(opt => opt.categoryId === category.id)
        })).filter(cat => cat.options.length > 0);
        
        return (
          <div className="space-y-4">
            {notListedLabel && (selectedValues.includes(FORM_NOT_LISTED_VALUE) || canToggleNotListedCategory) && (
              <div className="flex items-start space-x-2">
                <Checkbox
                  id={`${field.id}-not-listed`}
                  checked={selectedValues.includes(FORM_NOT_LISTED_VALUE)}
                  disabled={isFieldDisabled || !canToggleNotListedCategory}
                  onCheckedChange={() => canToggleNotListedCategory && onChange(nextNotListedCategories)}
                  data-testid={`checkbox-not-listed-${field.id}`}
                />
                <Label htmlFor={`${field.id}-not-listed`} className="font-normal cursor-pointer">{notListedLabel}</Label>
              </div>
            )}
            {groupedByCategory.map((category) => (
              <div key={category.id} className="space-y-2">
                {/* Category header - only show if multiple categories */}
                {groupedByCategory.length > 1 && (
                  <p className="text-sm font-medium text-slate-700">{category.name}</p>
                )}
                {/* Subcategory options */}
                <div className="space-y-2 pl-0">
                  {category.options.map((opt, optIndex) => {
                    const isChecked = selectedValues.includes(opt.subcategory);
                    const nextSelection = isChecked
                      ? selectedValues.filter(v => v !== opt.subcategory)
                      : applyExclusiveFormNotListedSelection(selectedValues, opt.subcategory);
                    const selectionIsAvailable = repeatableSelectionIsAvailable(nextSelection);
                    const isOptionDisabled = isFieldDisabled
                      || (isMaxReached && !isChecked)
                      || !selectionIsAvailable;
                    return (
                      <div key={`${category.id}-${optIndex}`} className="flex items-start space-x-2">
                        <Checkbox
                          id={`${field.id}-${category.id}-${optIndex}`}
                          checked={isChecked}
                          disabled={isOptionDisabled}
                          onCheckedChange={(checked) => {
                            if (isOptionDisabled) return;
                            onChange(checked
                              ? applyExclusiveFormNotListedSelection(selectedValues, opt.subcategory)
                              : selectedValues.filter(v => v !== opt.subcategory));
                          }}
                          data-testid={`checkbox-subcategory-${category.id}-${optIndex}`}
                        />
                        <Label 
                          htmlFor={`${field.id}-${category.id}-${optIndex}`} 
                          className={`font-normal cursor-pointer ${isOptionDisabled && !isChecked ? 'text-slate-400' : ''}`}
                        >
                          {opt.subcategory}
                        </Label>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
            {helpText && (
              <p className="text-xs text-slate-500 pt-2 border-t border-slate-200 mt-2">
                {helpText} ({selectedValues.length} selected)
              </p>
            )}
          </div>
        );

      case 'category_dropdown':
        if (categoriesLoading) {
          return (
            <div className="flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading options...
            </div>
          );
        }
        
        // Find the selected category and get its subcategories as options
        const selectedCategory = categories.find(cat => cat.id === field.category_id);
        const subcategoryOptions = categoryDropdownOptions;
        const effectiveSubcategoryOptions = subcategoryOptions.filter(option => (
          option !== '' && repeatableOptionIsAvailable(option?.value || option)
        ));
        
        if (!selectedCategory) {
          return (
            <p className="text-sm text-slate-500">
              No category configured for this field.
            </p>
          );
        }
        
        if (effectiveSubcategoryOptions.length === 0) {
          return (
            <p className="text-sm text-slate-500">
              {conditionalResolution.configured && !conditionalResolution.matchedRule
                ? 'No options are available until a conditional rule matches.'
                : subcategoryOptions.length > 0
                  ? 'All available options are already used in another row.'
                : `No options available for "${selectedCategory.name}".`}
            </p>
          );
        }
        
        return (
          <Select value={value || ''} onValueChange={isFieldDisabled ? undefined : onChange} disabled={isFieldDisabled}>
            <SelectTrigger data-testid={`select-category-dropdown-${field.id}`} className={isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''}>
              <SelectValue placeholder={field.placeholder || 'Select an option'} />
            </SelectTrigger>
            <SelectContent side="bottom">
              {effectiveSubcategoryOptions.map((option, index) => (
                <SelectItem key={option?.value || option || index} value={option?.value || option} data-testid={`option-subcategory-${index}`}>
                  {option?.label || option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        );

      case 'custom_field':
        if (customFieldLoading) {
          return (
            <div className="flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading options...
            </div>
          );
        }
        
        if (!customFieldDef) {
          return (
            <p className="text-sm text-slate-500">
              Custom field not found.
            </p>
          );
        }
        
        // Handle file upload custom field type
        if (customFieldDef.field_type === 'file') {
          return (
            <CustomFieldFileUpload
              fieldId={field.id}
              formId={formId}
              value={value}
              onChange={(fileData) => !isFieldDisabled && onChange(fileData)}
              allowedTypes={customFieldDef.allowed_file_types || []}
              publicAccess={customFieldDef.public_access === true}
              disabled={isFieldDisabled}
              label={field.label || customFieldDef.label || 'Upload File'}
            />
          );
        }
        
        // Handle text-based custom field types that don't need options
        const textBasedTypes = ['text', 'email', 'url', 'number', 'textarea', 'long_text', 'phone', 'date'];
        if (textBasedTypes.includes(customFieldDef.field_type)) {
          // Render appropriate input based on field_type
          if (customFieldDef.field_type === 'textarea' || customFieldDef.field_type === 'long_text') {
            const cfCharCount = (value || '').length;
            const cfMaxLen = customFieldDef.max_length;
            const cfMinLen = customFieldDef.min_length;
            const cfOverLimit = cfMaxLen && cfCharCount > cfMaxLen;
            const cfUnderLimit = cfMinLen && cfCharCount > 0 && cfCharCount < cfMinLen;
            return (
              <div className="space-y-1">
                <Textarea
                  value={value || ''}
                  onChange={(e) => !isFieldDisabled && onChange(e.target.value)}
                  placeholder={field.placeholder}
                  disabled={isFieldDisabled}
                  maxLength={cfMaxLen || undefined}
                  className={`${isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''} ${cfOverLimit ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                  data-testid={`textarea-custom-${field.id}`}
                />
                {(cfMaxLen || cfMinLen) && (
                  <div className="flex justify-between text-xs">
                    {cfMinLen ? (
                      <span className={cfUnderLimit ? 'text-red-500 font-medium' : 'text-slate-400'}>
                        Min: {cfMinLen} characters
                      </span>
                    ) : <span />}
                    {cfMaxLen ? (
                      <span className={cfOverLimit ? 'text-red-500 font-medium' : 'text-slate-400'}>
                        {cfCharCount} / {cfMaxLen}
                      </span>
                    ) : null}
                  </div>
                )}
              </div>
            );
          }
          
          if (customFieldDef.field_type === 'number') {
            return (
              <Input
                type="number"
                value={value || ''}
                onChange={(e) => !isFieldDisabled && onChange(e.target.value)}
                placeholder={field.placeholder}
                disabled={isFieldDisabled}
                className={isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''}
                data-testid={`input-custom-number-${field.id}`}
              />
            );
          }
          
          if (customFieldDef.field_type === 'date') {
            return (
              <Input
                type="date"
                value={value || ''}
                onChange={(e) => !isFieldDisabled && onChange(e.target.value)}
                disabled={isFieldDisabled}
                className={isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''}
                data-testid={`input-custom-date-${field.id}`}
              />
            );
          }
          
          // Default to text input for text, email, url, phone
          return (
            <Input
              type={customFieldDef.field_type === 'email' ? 'email' : customFieldDef.field_type === 'url' ? 'url' : 'text'}
              value={value || ''}
              onChange={(e) => !isFieldDisabled && onChange(e.target.value)}
              placeholder={field.placeholder}
              disabled={isFieldDisabled}
              className={isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''}
              data-testid={`input-custom-${customFieldDef.field_type}-${field.id}`}
            />
          );
        }
        
        if (customFieldDef.field_type === 'boolean') {
          const boolVal = value !== undefined && value !== null
            ? (value === true || value === 'true')
            : false;
          return (
            <div className="flex items-center space-x-3">
              <Switch
                id={field.id}
                checked={boolVal}
                onCheckedChange={(checked) => !isFieldDisabled && onChange(checked)}
                disabled={isFieldDisabled}
                data-testid={`switch-custom-boolean-${field.id}`}
              />
              <Label
                htmlFor={field.id}
                className={`font-normal cursor-pointer ${isFieldDisabled ? 'text-slate-400' : ''}`}
              >
                {boolVal ? 'Yes' : 'No'}
              </Label>
            </div>
          );
        }

        if (customFieldDef.field_type === 'countries') {
          const allowedCountries = customCountryOptions;
          let countriesValue;
          if (Array.isArray(value)) {
            countriesValue = value;
          } else if (value === null || value === undefined || value === '') {
            countriesValue = [];
          } else if (typeof value === 'string') {
            const trimmed = value.trim();
            if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
              try {
                const parsed = JSON.parse(trimmed);
                countriesValue = Array.isArray(parsed) ? parsed : [value];
              } catch {
                countriesValue = [value];
              }
            } else {
              countriesValue = [value];
            }
          } else {
            countriesValue = [value];
          }
          if (customCountryOptions.length === 0) {
            return <p className="text-sm text-slate-500">
              {conditionalResolution.configured && !conditionalResolution.matchedRule
                ? 'No countries are available until a conditional rule matches.'
                : 'No countries are available.'}
            </p>;
          }
          return (
            <MultiCountryCombobox
              countries={allowedCountries}
              value={countriesValue}
              onChange={(v) => !isFieldDisabled && onChange(v)}
              disabled={isFieldDisabled}
              placeholder={field.placeholder || 'Select countries...'}
              fieldId={field.id}
              isSelectionAllowed={repeatableSelectionIsAvailable}
            />
          );
        }

        if (customFieldDef.field_type === 'country') {
          const singleValue = Array.isArray(value) ? (value[0] || '') : (value || '');
          const allowedCountriesSingle = customCountryOptions.filter(country => (
            repeatableOptionIsAvailable(country.name)
            || (singleValue === country.code && repeatableOptionIsAvailable(country.code))
          ));
          if (allowedCountriesSingle.length === 0) {
            return <p className="text-sm text-slate-500">
              {conditionalResolution.configured && !conditionalResolution.matchedRule
                ? 'No countries are available until a conditional rule matches.'
                : customCountryOptions.length > 0
                  ? 'All available countries are already used in another row.'
                : 'No countries are available.'}
            </p>;
          }
          return (
            <CountryCombobox
              countries={allowedCountriesSingle}
              value={singleValue}
              onChange={(v) => !isFieldDisabled && onChange(v)}
              disabled={isFieldDisabled}
              placeholder={field.placeholder || 'Select a country...'}
              fieldId={field.id}
            />
          );
        }

        // For option-based types (checkbox, radio, picklist, dropdown), require options
        if (customFieldOptions.length === 0) {
          return (
            <p className="text-sm text-slate-500">
              {conditionalResolution.configured && !conditionalResolution.matchedRule
                ? 'No options are available until a conditional rule matches.'
                : 'No options configured for this field.'}
            </p>
          );
        }
        
        // Render based on custom field type
        // Options are objects with {label, value} properties
        if (customFieldDef.field_type === 'checkbox') {
          const effectiveCheckboxOptions = customFieldOptions.filter(option => (
            repeatableOptionIsAvailable(option.value || option.label || option)
          ));
          return (
            <div className="space-y-2">
              {effectiveCheckboxOptions.map((option, index) => {
                const optValue = option.value || option.label || option;
                const optLabel = option.label || option.value || option;
                const currentValues = Array.isArray(value) ? value : [];
                const isChecked = currentValues.includes(optValue);
                const nextSelection = isChecked
                  ? currentValues.filter(v => v !== optValue)
                  : [...currentValues, optValue];
                const selectionIsAvailable = repeatableSelectionIsAvailable(nextSelection);
                return (
                  <div key={index} className="flex items-center space-x-2">
                    <Checkbox
                      id={`${field.id}-${index}`}
                      checked={isChecked}
                      disabled={isFieldDisabled || !selectionIsAvailable}
                      onCheckedChange={(checked) => {
                        if (isFieldDisabled || !selectionIsAvailable) return;
                        onChange(checked
                          ? [...currentValues, optValue]
                          : currentValues.filter(v => v !== optValue));
                      }}
                      data-testid={`checkbox-custom-${field.id}-${index}`}
                    />
                    <Label htmlFor={`${field.id}-${index}`} className="font-normal cursor-pointer">
                      {optLabel}
                    </Label>
                  </div>
                );
              })}
            </div>
          );
        }
        
        if (customFieldDef.field_type === 'radio') {
          const effectiveRadioOptions = customFieldOptions.filter(option => (
            repeatableOptionIsAvailable(option.value || option.label || option)
          ));
          return (
            <RadioGroup value={value || ''} onValueChange={isFieldDisabled ? undefined : onChange} disabled={isFieldDisabled}>
              {effectiveRadioOptions.map((option, index) => {
                const optValue = option.value || option.label || option;
                const optLabel = option.label || option.value || option;
                return (
                  <div key={index} className="flex items-center space-x-2">
                    <RadioGroupItem 
                      value={optValue} 
                      id={`${field.id}-${index}`}
                      disabled={isFieldDisabled}
                      data-testid={`radio-custom-${field.id}-${index}`}
                    />
                    <Label htmlFor={`${field.id}-${index}`} className="font-normal cursor-pointer">
                      {optLabel}
                    </Label>
                  </div>
                );
              })}
            </RadioGroup>
          );
        }
        
        // Picklist: multi-select checkbox group
        if (customFieldDef.field_type === 'picklist') {
          const selectedValues = Array.isArray(value) ? value : [];
          const minSelections = customFieldDef.min_selections;
          const maxSelections = customFieldDef.max_selections;
          const hasMin = minSelections != null && minSelections > 0;
          const hasMax = maxSelections != null && maxSelections > 0;
          const isMaxReached = hasMax && selectedValues.length >= maxSelections;
          
          // Build help text
          let helpText = '';
          if (hasMin && hasMax) {
            if (minSelections === maxSelections) {
              helpText = `Please select exactly ${minSelections} option${minSelections > 1 ? 's' : ''}`;
            } else {
              helpText = `Please select between ${minSelections} and ${maxSelections} options`;
            }
          } else if (hasMin) {
            helpText = `Please select at least ${minSelections} option${minSelections > 1 ? 's' : ''}`;
          } else if (hasMax) {
            helpText = `Please select up to ${maxSelections} option${maxSelections > 1 ? 's' : ''}`;
          }
          
          return (
            <div className="space-y-2 p-3 bg-slate-50 rounded-lg border">
              {customFieldOptions.filter(option => (
                repeatableOptionIsAvailable(option.value || option.label || option)
              )).map((option, index) => {
                const optValue = option.value || option.label || option;
                const optLabel = option.label || option.value || option;
                const isChecked = selectedValues.includes(optValue);
                const nextSelection = isChecked
                  ? selectedValues.filter(v => v !== optValue)
                  : [...selectedValues, optValue];
                const selectionIsAvailable = repeatableSelectionIsAvailable(nextSelection);
                // Disable unselected options when max is reached
                const isOptionDisabled = isFieldDisabled || (isMaxReached && !isChecked)
                  || !selectionIsAvailable;
                return (
                  <div key={index} className="flex items-center space-x-2">
                    <Checkbox
                      id={`${field.id}-${index}`}
                      checked={isChecked}
                      disabled={isOptionDisabled}
                      onCheckedChange={(checked) => {
                        if (isOptionDisabled) return;
                        if (checked) {
                          onChange([...selectedValues, optValue]);
                        } else {
                          onChange(selectedValues.filter(v => v !== optValue));
                        }
                      }}
                      data-testid={`checkbox-picklist-${field.id}-${index}`}
                    />
                    <Label 
                      htmlFor={`${field.id}-${index}`} 
                      className={`font-normal cursor-pointer ${isOptionDisabled && !isChecked ? 'text-slate-400' : ''}`}
                    >
                      {optLabel}
                    </Label>
                  </div>
                );
              })}
              {helpText && (
                <p className="text-xs text-slate-500 pt-2 border-t border-slate-200 mt-2">
                  {helpText} ({selectedValues.length} selected)
                </p>
              )}
            </div>
          );
        }
        
        // Default: dropdown/select
        const effectiveCustomFieldOptions = customFieldOptions.filter((option) => {
          const optValue = option.value || option.label || option;
          return optValue && repeatableOptionIsAvailable(optValue);
        });
        if (effectiveCustomFieldOptions.length === 0 && customFieldOptions.length > 0) {
          return <p className="text-sm text-slate-500">
            All available options are already used in another row.
          </p>;
        }
        return (
          <Select value={value || ''} onValueChange={isFieldDisabled ? undefined : onChange} disabled={isFieldDisabled}>
            <SelectTrigger data-testid={`select-custom-field-${field.id}`} className={isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''}>
              <SelectValue placeholder={field.placeholder || 'Select an option'} />
            </SelectTrigger>
            <SelectContent side="bottom">
              {effectiveCustomFieldOptions.map((option, index) => {
                const optValue = option.value || option.label || option;
                const optLabel = option.label || option.value || option;
                return (
                  <SelectItem key={index} value={optValue} data-testid={`option-custom-${field.id}-${index}`}>
                    {optLabel}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        );

      case 'communication_preferences':
        return (
          <CommunicationPreferencesField
            field={field}
            value={value}
            onChange={onChange}
            disabled={isFieldDisabled}
            memberInfo={memberInfo}
            formId={formId}
            formMemberRoleId={formMemberRoleId}
            communicationMemberContext={communicationMemberContext}
            communicationAccess={communicationAccess}
            communicationEligibilityError={communicationEligibilityError}
            communicationEligibilityReady={communicationEligibilityReady}
            conditionalResolution={conditionalResolution}
          />
        );

      case 'list':
        const listValues = Array.isArray(value) ? value : [];
        return (
          <div className="space-y-2">
            {listValues.map((item, index) => (
              <div key={index} className="flex items-center gap-2">
                <Input
                  value={item}
                  onChange={(e) => {
                    if (isFieldDisabled) return;
                    const newValues = [...listValues];
                    newValues[index] = e.target.value;
                    onChange(newValues);
                  }}
                  placeholder={field.placeholder || 'Enter value...'}
                  disabled={isFieldDisabled}
                  className={isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : ''}
                  data-testid={`input-list-item-${field.id}-${index}`}
                />
                {!isFieldDisabled && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => {
                      const newValues = listValues.filter((_, i) => i !== index);
                      onChange(newValues);
                    }}
                    className="h-9 w-9 text-red-600 hover:text-red-700 hover:bg-red-50"
                    data-testid={`button-remove-list-item-${field.id}-${index}`}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </div>
            ))}
            {!isFieldDisabled && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onChange([...listValues, ''])}
                className="gap-1"
                data-testid={`button-add-list-item-${field.id}`}
              >
                <Plus className="h-4 w-4" />
                Add Item
              </Button>
            )}
            {listValues.length === 0 && isFieldDisabled && (
              <p className="text-sm text-slate-500">No items added</p>
            )}
          </div>
        );

      case 'country':
        const availableCountries = availableCountryOptions.filter(country => (
          repeatableOptionIsAvailable(country.name)
          || (value === country.code && repeatableOptionIsAvailable(country.code))
        ));
        const defaultCountryName = field.default_country 
          ? (COUNTRIES.find(c => c.code === field.default_country)?.name || '') 
          : '';
        
        return (
          <CountryCombobox
            countries={availableCountries}
            value={value || defaultCountryName}
            onChange={onChange}
            disabled={isFieldDisabled}
            placeholder="Select a country..."
            fieldId={field.id}
            notListedLabel={repeatableOptionIsAvailable(FORM_NOT_LISTED_VALUE)
              ? (notListedDisplayLabel || availableCountryNotListedLabel)
              : ''}
          />
        );

      case 'countries':
        const availableCountriesMulti = availableCountryOptions;
        const defaultCountriesNames = (field.default_countries || [])
          .map(code => COUNTRIES.find(c => c.code === code)?.name)
          .filter(Boolean);
        const countriesValue = Array.isArray(value) && value.length > 0 ? value : defaultCountriesNames;
        
        return (
          <MultiCountryCombobox
            countries={availableCountriesMulti}
            value={countriesValue}
            onChange={onChange}
            disabled={isFieldDisabled}
            placeholder="Select countries..."
            fieldId={field.id}
            notListedLabel={notListedDisplayLabel || availableCountryNotListedLabel}
            isSelectionAllowed={repeatableSelectionIsAvailable}
          />
        );

      case 'contact':
        const contactValue = typeof value === 'object' && value !== null ? value : {};
        
        const contactSubFieldDefaults = {
          firstName: { visible: true, required: true },
          lastName: { visible: true, required: true },
          jobTitle: { visible: true, required: false },
          organisation: { visible: true, required: false },
          email: { visible: true, required: true },
        };
        const contactSubFields = field.contact_sub_fields || contactSubFieldDefaults;
        const getSubFieldConfig = (key) => contactSubFields[key] || contactSubFieldDefaults[key];
        const isSubVisible = (key) => getSubFieldConfig(key).visible !== false;
        const isSubRequired = (key) => field.required && getSubFieldConfig(key).required === true;
        
        const validateContactField = (contactData) => {
          if (!field.required) {
            onValidityChange?.(field.id, true);
            return true;
          }
          const requiredSubs = ['firstName', 'lastName', 'jobTitle', 'organisation', 'email'].filter(k => isSubVisible(k) && isSubRequired(k));
          const isValid = requiredSubs.every(k => !!contactData[k]?.trim());
          onValidityChange?.(field.id, isValid);
          return isValid;
        };
        
        const handleContactChange = (subField, subValue) => {
          const newContactValue = {
            ...contactValue,
            [subField]: subValue
          };
          onChange(newContactValue);
          validateContactField(newContactValue);
        };

        const contactSubFieldDefs = [
          { key: 'firstName', label: 'First name', type: 'text', placeholder: 'First name' },
          { key: 'lastName', label: 'Last name', type: 'text', placeholder: 'Last name' },
          { key: 'jobTitle', label: 'Job title', type: 'text', placeholder: 'Job title' },
          { key: 'organisation', label: 'Organisation', type: 'text', placeholder: 'Organisation' },
          { key: 'email', label: 'Email', type: 'email', placeholder: 'Email address' },
        ];
        const visibleSubFields = contactSubFieldDefs.filter(sf => isSubVisible(sf.key));
        if (visibleSubFields.length === 0) return null;
        const topRowFields = visibleSubFields.filter(sf => sf.key === 'firstName' || sf.key === 'lastName');
        const restFields = visibleSubFields.filter(sf => sf.key !== 'firstName' && sf.key !== 'lastName');
        
        return (
          <div 
            className="space-y-4 p-4 bg-slate-50 border border-slate-200 rounded-lg"
            data-testid={`contact-field-${field.id}`}
          >
            {topRowFields.length > 0 && (
              <div className={`grid grid-cols-1 ${topRowFields.length > 1 ? 'sm:grid-cols-2' : ''} gap-4`}>
                {topRowFields.map(sf => (
                  <div key={sf.key} className="space-y-1.5">
                    <Label htmlFor={`${field.id}-${sf.key}`} className="text-sm">
                      {sf.label}
                      {isSubRequired(sf.key) && <span className="text-red-500 ml-1">*</span>}
                    </Label>
                    <Input
                      id={`${field.id}-${sf.key}`}
                      type={sf.type}
                      value={contactValue[sf.key] || ''}
                      onChange={(e) => handleContactChange(sf.key, e.target.value)}
                      placeholder={sf.placeholder}
                      disabled={isFieldDisabled}
                      className={`${isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : 'bg-white'}`}
                      data-testid={`input-contact-${sf.key.toLowerCase()}-${field.id}`}
                    />
                  </div>
                ))}
              </div>
            )}
            {restFields.map(sf => (
              <div key={sf.key} className="space-y-1.5">
                <Label htmlFor={`${field.id}-${sf.key}`} className="text-sm">
                  {sf.label}
                  {isSubRequired(sf.key) && <span className="text-red-500 ml-1">*</span>}
                </Label>
                <Input
                  id={`${field.id}-${sf.key}`}
                  type={sf.type}
                  value={contactValue[sf.key] || ''}
                  onChange={(e) => handleContactChange(sf.key, e.target.value)}
                  placeholder={sf.placeholder}
                  disabled={isFieldDisabled}
                  className={isFieldDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : 'bg-white'}
                  data-testid={`input-contact-${sf.key.toLowerCase()}-${field.id}`}
                />
              </div>
            ))}
          </div>
        );

      case 'grouped_question': {
        const groupedValue = (value && typeof value === 'object') ? value : {};
        const subQuestions = Array.isArray(field.sub_questions) ? field.sub_questions : [];
        const rawMin = Number(field.min_completed);
        const minRequired = Number.isFinite(rawMin)
          ? Math.max(0, Math.min(rawMin, subQuestions.length))
          : subQuestions.length;
        const rawMax = Number(field.max_completed);
        const maxAllowed = Number.isFinite(rawMax)
          ? Math.max(minRequired, Math.min(rawMax, subQuestions.length))
          : subQuestions.length;
        const answeredCount = subQuestions.reduce((count, sq) => {
          const answer = groupedValue[sq.id];
          return count + (typeof answer === 'string' && answer.trim() ? 1 : 0);
        }, 0);

        const groupedHelperText = minRequired === maxAllowed
          ? `Answer exactly ${minRequired} of ${subQuestions.length}`
          : maxAllowed >= subQuestions.length
            ? `Answer at least ${minRequired} of ${subQuestions.length}`
            : `Answer between ${minRequired} and ${maxAllowed} of ${subQuestions.length}`;

        const handleSubQuestionChange = (subId, subValue) => {
          onChange({ ...groupedValue, [subId]: subValue });
        };

        if (subQuestions.length === 0) {
          return (
            <div
              className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-500"
              data-testid={`grouped-question-${field.id}`}
            >
              No sub-questions configured.
            </div>
          );
        }

        return (
          <div
            className="space-y-4 p-4 bg-slate-50 border border-slate-200 rounded-lg"
            data-testid={`grouped-question-${field.id}`}
          >
            {(minRequired > 0 || maxAllowed < subQuestions.length) && (
              <p className="text-sm text-slate-500" data-testid={`grouped-question-helper-${field.id}`}>
                {groupedHelperText}
              </p>
            )}
            {subQuestions.map((sq) => {
              const isEmpty = !(typeof groupedValue[sq.id] === 'string' && groupedValue[sq.id].trim());
              const subDisabled = isFieldDisabled || (isEmpty && answeredCount >= maxAllowed);
              return (
                <div key={sq.id} className="space-y-1.5">
                  <Label htmlFor={`${field.id}-${sq.id}`} className="text-sm">
                    {sq.label || 'Untitled question'}
                  </Label>
                  <Textarea
                    id={`${field.id}-${sq.id}`}
                    value={groupedValue[sq.id] || ''}
                    onChange={(e) => handleSubQuestionChange(sq.id, e.target.value)}
                    placeholder={sq.placeholder || ''}
                    disabled={subDisabled}
                    rows={3}
                    className={subDisabled ? 'bg-slate-100 cursor-not-allowed opacity-60' : 'bg-white'}
                    data-testid={`textarea-grouped-${field.id}-${sq.id}`}
                  />
                </div>
              );
            })}
          </div>
        );
      }

      case 'repeatable_rows':
        return renderRepeatableRows();

      case 'instructions':
        return null;

      case 'image':
        return null;

      case 'signature':
        return (
          <SignatureField
            fieldId={field.id}
            value={amendment ? value : (value?.data || value)}
            onChange={onChange}
            evidenceOnly={!!amendment}
            onPendingChange={amendment ? waiting => amendment.setControlPending(field.id, waiting) : undefined}
            disabled={isFieldDisabled}
            required={field.required}
            label={field.label}
          />
        );

      case 'sales_bundle':
        return <BundleSelectionField field={field} formId={formId} value={value} onChange={onChange} disabled={disabled} onValidityChange={onValidityChange} />;
      case 'sales_cart':
        return <CartField field={field} formId={formId} value={value} onChange={onChange} disabled={disabled} onValidityChange={onValidityChange}
          showCartContents={!allFields.some(other => other.type === 'sales_cart_view' && !hiddenFieldIds.has(other.id))} />;
      case 'sales_cart_view': {
        const source = allFields.find(other => other.type === 'sales_cart');
        if (!source) return <p className="text-sm text-muted-foreground">Add a Cart element to this form to display its contents here.</p>;
        if (hiddenFieldIds.has(source.id)) return null;
        return <CartField field={source} formId={formId} value={allFormValues[source.id]} viewOnly
          onChange={next => onCartChange?.(source.id, next)} disabled={disabled || source.locked || !onCartChange}
          onValidityChange={(_id, valid) => onValidityChange?.(field.id, valid)} />;
      }
      case 'membership_payment':
        return (
          <MembershipPaymentField
            formId={formId}
            key={membershipPaymentMemberId || 'no-member'}
            resolvedMemberId={membershipPaymentMemberId}
            value={value}
            onChange={onChange}
            disabled={isFieldDisabled}
            field={field}
            allFormValues={allFormValues}
          />
        );

      // Task #3483: generic Payment field. The actual payment UI replaces
      // the Submit button (FormPaymentSubmit); here we render an
      // informational summary card showing the derived amount.
      case 'payment': {
        const symbols = { GBP: '\u00a3', USD: '$', EUR: '\u20ac', AUD: 'A$', NZD: 'NZ$' };
        const cur = (field.payment_currency || 'GBP').toUpperCase();
        const bundleSource = (allFields || []).some(source => source.id === field.price_field_id && ['sales_bundle', 'sales_cart'].includes(source.type));
        let raw = !bundleSource && field.price_field_id ? allFormValues?.[field.price_field_id] : null;
        if (typeof raw === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(raw)) raw = null;
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) raw = raw.amount ?? raw.value ?? null;
        if (typeof raw === 'string') raw = raw.replace(/[^0-9.\-]/g, '');
        const amt = Number(raw);
        const derived = Number.isFinite(amt) && amt > 0 ? Math.round(amt * 100) / 100 : 0;
        // Task #3498: when a conditional membership rule matches, the real
        // amount is the server-derived membership fee — never the (usually
        // absent) price-source answer.
        const mq = membershipFeeQuote;
        const useQuote = !!mq?.matched || bundleSource;
        const quoteAmount = useQuote && mq?.quote?.required !== false ? Number(mq?.quote?.amount) : null;
        const displayCur = (useQuote && mq?.quote?.currency) ? mq.quote.currency.toUpperCase() : cur;
        const amount = useQuote ? (Number.isFinite(quoteAmount) ? quoteAmount : null) : derived;
        const membership = useQuote ? (mq?.quote?.membership || null) : null;
        return (
          <div className="border rounded-md p-4 bg-slate-50 space-y-1" data-testid={`payment-summary-${field.id}`}>
            <p className="text-sm font-medium">{field.payment_label || 'Payment'}</p>
            {field.payment_description && (
              <p className="text-xs text-slate-500">{field.payment_description}</p>
            )}
            {useQuote && (!mq || mq.loading || (!mq.quote && !mq.error)) ? (
              <p className="text-sm text-slate-500" data-testid={`payment-summary-amount-${field.id}`}>
                Calculating the amount due…
              </p>
            ) : useQuote && mq?.error ? (
              <p className="text-sm text-red-600" data-testid={`payment-summary-amount-${field.id}`}>
                {mq.error}
              </p>
            ) : (
              <p className="text-sm">
                Amount due:{' '}
                <span className="font-semibold" data-testid={`payment-summary-amount-${field.id}`}>
                  {`${symbols[displayCur] || displayCur + ' '}${(amount ?? 0).toFixed(2)}`}
                </span>
              </p>
            )}
            {membership && (
              <p className="text-xs text-slate-500" data-testid={`payment-summary-membership-${field.id}`}>
                {[membership.config_name, membership.tier_label, membership.membership_year].filter(Boolean).join(' — ')}
              </p>
            )}
            <p className="text-xs text-slate-500">You'll be asked to pay when you submit this form.</p>
          </div>
        );
      }

      default:
        return <p className="text-sm text-slate-500">Unsupported field type: {field.type}</p>;
    }
  };

  const renderNotListedText = () => {
    if (!hasNotListedSelection) return null;
    const invalid = !notListedText.trim()
      || notListedText.trim().length > FORM_NOT_LISTED_TEXT_MAX_LENGTH;
    return (
      <div className="space-y-1">
        <Label htmlFor={`${field.id}-not-listed-text`}>Please specify</Label>
        <Input
          id={`${field.id}-not-listed-text`}
          type="text"
          value={notListedText}
          onChange={event => onFormNotListedTextChange?.(event.target.value)}
          required
          maxLength={FORM_NOT_LISTED_TEXT_MAX_LENGTH}
          disabled={isFieldDisabled}
          aria-invalid={invalid}
          data-testid={`input-not-listed-text-${field.id}`}
        />
      </div>
    );
  };

  const renderFieldWithNotListedText = () => (
    <>
      {renderField()}
      {renderNotListedText()}
    </>
  );

  // The final checkout replaces the active generic payment field in-place.
  // Return null here (rather than only hiding renderField()) so its label and
  // outer spacing wrapper are not duplicated alongside FormPaymentSubmit.
  if (field.type === 'payment' && suppressPaymentSummary
    && !allFields.some(f => f.type === 'sales_cart_view' && !hiddenFieldIds.has(f.id))) {
    return null;
  }

  if (field.type === 'image_buttons') {
    const imageOptions = imageButtonOptions;
    return (
      <div className="space-y-2">
        {field.label && (
          <div>
            <Label>{field.label}</Label>
            {field.description && (
              <p className="text-sm text-slate-500 mt-1">{field.description}</p>
            )}
          </div>
        )}
        <div 
          className="flex flex-wrap gap-3 justify-center"
          data-testid={`image-buttons-${field.id}`}
        >
          {imageOptions.map((option, idx) => {
            const isSelected = value === option.value;
            return (
              <button
                key={idx}
                type="button"
                disabled={isFieldDisabled}
                onClick={() => {
                  if (!isFieldDisabled) {
                    onChange(option.value);
                  }
                }}
                className={cn(
                  "relative flex flex-col items-center gap-2 p-2 rounded-md border-2 transition-all cursor-pointer",
                  "hover-elevate active-elevate-2",
                  "flex-1 min-w-[100px] max-w-[200px]",
                  isSelected 
                    ? "border-blue-500 bg-blue-50 ring-2 ring-blue-200" 
                    : "border-slate-200 bg-white",
                  isFieldDisabled && "opacity-50 cursor-not-allowed"
                )}
                data-testid={`image-button-${field.id}-${idx}`}
              >
                {isSelected && (
                  <div className="absolute top-1 right-1 w-5 h-5 bg-blue-500 rounded-full flex items-center justify-center z-10">
                    <Check className="w-3 h-3 text-white" />
                  </div>
                )}
                {option.image_url ? (
                  <img 
                    src={option.image_url} 
                    alt={option.label || `Option ${idx + 1}`}
                    className="w-full h-24 object-cover rounded"
                  />
                ) : (
                  <div className="w-full h-24 bg-slate-100 rounded flex items-center justify-center text-slate-400 text-xs">
                    No image
                  </div>
                )}
                {option.label && (
                  <span className={cn(
                    "text-xs font-medium text-center",
                    isSelected ? "text-blue-700" : "text-slate-600"
                  )}>
                    {option.label}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  if (field.type === 'image') {
    return (
      <div 
        className="w-full rounded-lg overflow-hidden"
        data-testid={`image-display-${field.id}`}
      >
        {field.image_url ? (
          <img 
            src={field.image_url} 
            alt={field.image_alt || ''} 
            className="w-full rounded-lg"
            style={{ 
              maxHeight: `${field.image_max_height || 300}px`,
              objectFit: field.image_fit || 'cover'
            }}
          />
        ) : (
          <div className="flex items-center justify-center p-8 bg-slate-100 border border-slate-200 rounded-lg text-slate-400 text-sm">
            No image configured
          </div>
        )}
      </div>
    );
  }

  if (field.type === 'instructions') {
    // Conditional logic "set value" rules can override the displayed content by
    // writing rich-text HTML into this field's live value. When an active rule
    // targets this instructions field, render its content; otherwise fall back
    // to the originally authored field.content.
    const overrideContent = typeof value === 'string' && value.trim() !== '' ? value : null;
    const rawContent = overrideContent ?? field.content ?? '<p>No instructions provided.</p>';
    const sanitizedContent = DOMPurify.sanitize(rawContent);
    return (
      <div 
        className="prose prose-sm max-w-none p-4 bg-blue-50 border border-blue-200 rounded-lg"
        data-testid={`instructions-${field.id}`}
      >
        {field.label && (
          <h4 className="text-sm font-semibold text-blue-900 mb-2">{field.label}</h4>
        )}
        <div 
          className="text-blue-800 [&>p]:mb-2 [&>ul]:list-disc [&>ul]:pl-4 [&>ol]:list-decimal [&>ol]:pl-4"
          dangerouslySetInnerHTML={{ __html: sanitizedContent }}
        />
      </div>
    );
  }

  if (hideLabel) {
    return repeatableContainerHidden ? (
      <div
        hidden
        aria-hidden="true"
        data-testid={`repeatable-empty-container-${field.id}`}
      >
        {renderFieldWithNotListedText()}
      </div>
    ) : renderFieldWithNotListedText();
  }

  return (
    <div
      className={repeatableContainerHidden ? 'hidden' : 'space-y-2'}
      hidden={repeatableContainerHidden}
      aria-hidden={repeatableContainerHidden ? 'true' : undefined}
      data-testid={repeatableContainerHidden ? `repeatable-empty-container-${field.id}` : undefined}
    >
      <div>
        <Label htmlFor={field.id}>
          {field.label}
          {field.required && <span className="text-red-500 ml-1">*</span>}
        </Label>
        {field.description && (
          <p className="text-sm text-slate-500 mt-1">{field.description}</p>
        )}
      </div>
      {renderFieldWithNotListedText()}
    </div>
  );
}
import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Columns3,
  Download,
  Eye,
  EyeOff,
  GripVertical,
  Loader2,
  PanelLeft,
  PanelLeftClose,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { COUNTRIES } from "@/data/countries";
import CustomFieldFileUpload, {
  CustomFieldFileDisplay,
} from "@/components/CustomFieldFileUpload";
import SortableHeader from "@/components/SortableHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import MultiSelectFilter from "@/components/MultiSelectFilter";
import FilterOperatorMenu from "@/components/FilterOperatorMenu";
import SavedViewSwitcher from "@/components/SavedViewSwitcher";
import { useSavedListViews } from "@/hooks/useSavedListViews";
import {
  applyRecordPermissionToggle,
  arrayValue,
  buildRecordPayload,
  customObjectDetailLayout,
  evaluateCustomObjectVisibility,
  fieldAccess,
  formatRecordValue,
  normalizeRecordPermissions,
  objectPresentation,
  optionValues,
  readableFields,
  sharedListFields,
  unplacedRelationshipPanels,
  validateRecordValues,
  writableFields,
} from "./customObjects/recordHelpers";
import { RelatedRecordsPanel, useRelatedRecordDefinitions } from "./customObjects/RelatedRecordsPanel";
import { relationshipBackPath } from "./customObjects/relationshipHelpers";
import { ArchiveDependentsNotice, archiveCascadeBody, archiveDependentsBlocked, archiveDependentsFromError } from "./customObjects/ArchiveDependentsNotice";
import { loadCustomObjectFields } from "./customObjects/relationshipApi";
import { RecordFieldControl } from "./customObjects/RecordFieldControls";
import {
  activeRecordFilters,
  boundedLabels,
  buildRecordQueryString,
  chainedValuesFor,
  initialRecordListState,
  normalizeListMetadata,
  reconcileColumns,
  reconcileFilters,
  reconcileOrder,
  recordListReducer,
  relationshipValuesFor,
} from "./customObjects/recordListHelpers.mjs";

class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const request = async (path, options = {}) => {
  const response = await fetch(path, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new ApiError(
      response.status,
      body.message || body.error || `Request failed (${response.status})`,
      body.details,
    );
  return body;
};

const countriesByCode = Object.fromEntries(
  COUNTRIES.map((country) => [country.code, country.name]),
);
const fileDisplayValue = (value) => {
  const file = Array.isArray(value) ? value[0] : value;
  if (!file || typeof file !== "object" || file.file_url) return file;
  return {
    ...file,
    file_url: file.url || file.path,
    file_name: file.name,
  };
};
const capability = (source, name) => {
  const capabilities = source?.capabilities || source?.permissions;
  if (!capabilities) return true;
  const shortName = name.replace(/_records$/, "");
  if (Array.isArray(capabilities))
    return capabilities.includes(name) || capabilities.includes(shortName);
  return (
    capabilities[name] ??
    capabilities[shortName] ??
    capabilities[`can_${name}`] ??
    true
  );
};
const recordsPath = (objectId) => `/CustomObjectsAdmin/${objectId}/records`;
const csvCell = (value) => {
  const text = value == null
    ? ""
    : typeof value === "object"
      ? JSON.stringify(value)
      : String(value);
  return `"${text.replaceAll('"', '""')}"`;
};

function PageState({ title, message, retry }) {
  return (
    <Card className="mx-auto max-w-3xl">
      <CardContent className="py-14 text-center">
        <CircleAlert className="mx-auto mb-3 h-7 w-7 text-slate-400" />
        <h2 className="font-semibold text-slate-900">{title}</h2>
        <p className="mt-1 text-sm text-slate-600">{message}</p>
        {retry && (
          <Button variant="outline" className="mt-4" onClick={retry}>
            Try again
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function useSchema(objectId) {
  const objectQuery = useQuery({
    queryKey: ["custom-objects", objectId],
    queryFn: () => request(`/api/custom-objects/${objectId}`),
    retry: false,
  });
  const fieldsQuery = useQuery({
    queryKey: ["custom-objects", objectId, "record-fields"],
    queryFn: () => loadCustomObjectFields(objectId, {
      includeInactive: true,
      request,
    }),
    retry: false,
  });
  return {
    objectQuery,
    fieldsQuery,
    object: objectQuery.data,
    fields: fieldsQuery.data?.data || fieldsQuery.data || [],
  };
}

function Workspace({
  children,
  object,
  backToRecords = false,
  backTo,
  showBackLink = true,
}) {
  return (
    <main className="min-h-screen bg-slate-50/70 p-4 md:p-8">
      <div className="mx-auto max-w-7xl">
        {showBackLink && (
          <Link
            to={
              backTo ||
              (backToRecords
                ? recordsPath(object?.id)
                : `/CustomObjectsAdmin/${object?.id}`)
            }
            className="mb-5 inline-flex items-center text-sm font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="mr-2 h-4 w-4" />
            {backTo ? "Back" : backToRecords ? `All ${object?.plural_label || "records"}` : "Object setup"}
          </Link>
        )}
        {children}
      </div>
    </main>
  );
}

const filterOperators = (type) => {
  if (type === "relationship")
    return [
      ["any_of", "is any of"],
      ["none_of", "is none of"],
      ["is_empty", "is empty"],
      ["is_not_empty", "is not empty"],
    ];
  if (type === "boolean") return [["equals", "is"]];
  if (["number", "decimal", "date"].includes(type))
    return [
      ["equals", "equals"],
      ["gte", "at least"],
      ["lte", "at most"],
    ];
  if (["dropdown", "picklist", "country", "countries", "list"].includes(type))
    return [
      ["any_of", "is any of"],
      ["none_of", "is none of"],
    ];
  return [
    ["contains", "contains"],
    ["equals", "equals"],
    ["is_empty", "is empty"],
    ["is_not_empty", "is not empty"],
  ];
};

function RelationshipFilterValue({ field, objectId, value, onChange }) {
  const [search, setSearch] = useState("");
  const selected = Array.isArray(value) ? value : value ? [value] : [];
  const picker = useQuery({
    queryKey: ["custom-object-relationship-filter-picker", objectId, field.id, search, selected.join(",")],
    enabled: Boolean(objectId && field.id),
    retry: false,
    queryFn: () => request(`/api/custom-objects/${objectId}/relationship-filter-options?${new URLSearchParams({
      fieldId: field.id, page: "1", pageSize: "50", search, selected: JSON.stringify(selected),
    })}`),
  });
  const options = (picker.data?.data || []).map((record) => ({
    value: String(record.id),
    label: record.primary_label || record.display_value || "Unavailable record",
  }));
  return (
    <div className="space-y-1">
      <Input
        className="h-7 w-full text-xs"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Search related records"
      />
      <MultiSelectFilter
        options={options}
        selected={selected}
        onChange={onChange}
        placeholder={picker.isFetching ? "Searching…" : "Select related records"}
        className="h-8 w-full text-xs"
      />
    </div>
  );
}

function FilterValue({ field, objectId, value, onChange }) {
  const type = field.field_type;
  if (type === "relationship")
    return <RelationshipFilterValue field={field} objectId={objectId} value={value} onChange={onChange} />;
  if (type === "boolean")
    return (
      <Select value={String(value ?? "")} onValueChange={(next) => onChange(next === "true")}>
        <SelectTrigger className="w-32"><SelectValue placeholder="Choose" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="true">Yes</SelectItem>
          <SelectItem value="false">No</SelectItem>
        </SelectContent>
      </Select>
    );
  if (["dropdown", "picklist"].includes(type))
    return (
      <MultiSelectFilter
        options={optionValues(field)}
        selected={Array.isArray(value) ? value : value ? [value] : []}
        onChange={onChange}
        placeholder="Choose values"
        className="h-8 w-full text-xs"
      />
    );
  if (["country", "countries"].includes(type)) {
    const allowed = field.all_countries !== false
      ? COUNTRIES
      : COUNTRIES.filter((country) => arrayValue(field.selected_countries).includes(country.code));
    return (
      <MultiSelectFilter
        options={allowed.map((country) => ({ value: country.code, label: country.name }))}
        selected={Array.isArray(value) ? value : value ? [value] : []}
        onChange={onChange}
        placeholder="Choose countries"
        className="h-8 w-full text-xs"
      />
    );
  }
  if (type === "list")
    return (
      <Textarea
        className="min-h-20 w-full text-xs"
        value={(Array.isArray(value) ? value : value ? [value] : []).join("\n")}
        onChange={(event) => onChange(event.target.value.split("\n").map((item) => item.trim()).filter(Boolean))}
        placeholder="One value per line"
      />
    );
  return (
    <Input
      className="w-48"
      type={["number", "decimal"].includes(type) ? "number" : type === "date" ? "date" : "text"}
      step={type === "decimal" ? "any" : undefined}
      value={value ?? ""}
      onChange={(event) => onChange(event.target.value)}
      placeholder="Filter value"
    />
  );
}

export function CustomObjectRecordList() {
  const { objectId } = useParams();
  return <CustomObjectRecordListWorkspace key={objectId} objectId={objectId} />;
}

function CustomObjectRecordListWorkspace({ objectId }) {
  const { memberInfo, organizationInfo, isFeatureExcluded } = useMemberAccess();
  const { objectQuery, fieldsQuery, object, fields } = useSchema(objectId);
  const [state, dispatch] = useReducer(recordListReducer, initialRecordListState);
  // On phones the filters would squeeze the results away, so they open on request.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => window.innerWidth < 768);
  const [filterSearch, setFilterSearch] = useState("");
  const [filterOrder, setFilterOrder] = useState([]);
  const [hiddenFilterIds, setHiddenFilterIds] = useState([]);
  const [columns, setColumns] = useState([]);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [draggedFilter, setDraggedFilter] = useState(null);
  const [draggedColumn, setDraggedColumn] = useState(null);
  const restoredViewRef = useRef(false);
  const pendingViewRef = useRef(null);
  const tenantKey =
    memberInfo?.tenant_id || organizationInfo?.tenant_id || memberInfo?.organization_id || "tenant";
  const storageKey = `custom-object-list:${tenantKey}:${memberInfo?.id || "member"}:${objectId}`;

  const readable = useMemo(() => readableFields(fields), [fields]);
  const requestedRelationshipColumns = useMemo(
    () => columns
      .filter((column) => column.kind === "relationship" && column.visible)
      .map((column) => String(column.id)),
    [columns],
  );
  const requestedChainedColumns = useMemo(
    () => columns
      .filter((column) => column.kind === "chained" && column.visible)
      .map((column) => String(column.id)),
    [columns],
  );
  const queryString = useMemo(
    () => buildRecordQueryString(state, {
      relationshipColumns: requestedRelationshipColumns,
      chainedColumns: requestedChainedColumns,
    }),
    [state, requestedRelationshipColumns, requestedChainedColumns],
  );
  const recordsQuery = useQuery({
    queryKey: ["custom-object-records", objectId, queryString],
    queryFn: () => request(`/api/custom-objects/${objectId}/records?${queryString}`),
    enabled: !!object && !objectQuery.error && !fieldsQuery.error,
    retry: false,
  });
  const records = recordsQuery.data?.data || [];
  const total = recordsQuery.data?.total || 0;
  const listMetadataResolved = Boolean(recordsQuery.data?.metadata);
  const pages = Math.max(1, Math.ceil(total / state.pageSize));
  useEffect(() => {
    if (!recordsQuery.isFetching && state.page > pages)
      dispatch({ type: "page", value: pages });
  }, [recordsQuery.isFetching, state.page, pages]);
  const listMetadata = useMemo(
    () => normalizeListMetadata(recordsQuery.data, readable),
    [recordsQuery.data, readable],
  );
  const listFields = useMemo(
    () => listMetadata.fields.filter((field) => field.is_active !== false && field.field_access !== "none"),
    [listMetadata.fields],
  );
  const relationshipDefinitions = useMemo(
    () => listMetadata.relationships,
    [listMetadata.relationships],
  );
  const chainedColumnDefinitions = useMemo(
    () => listMetadata.chainedColumns,
    [listMetadata.chainedColumns],
  );
  const chainedColumnsError = listMetadata.chainedColumnsError;
  const filterDefinitions = useMemo(
    () => [
      ...listFields.filter((field) => field.field_type !== "file"),
      ...relationshipDefinitions,
    ],
    [listFields, relationshipDefinitions],
  );
  const availableColumns = useMemo(
    () => [
      { id: "name", label: object?.singular_label || "Name", kind: "core", locked: true, sortable: false },
      ...listFields.map((field) => ({
        ...field, id: String(field.id), label: field.label, kind: "field", sortable: field.sortable !== false,
      })),
      ...relationshipDefinitions.map((relationship) => ({
        ...relationship, kind: "relationship",
      })),
      ...chainedColumnDefinitions.map((column) => ({
        ...column, kind: "chained", sortable: false, filterable: false,
      })),
      { id: "updated_at", label: "Updated", kind: "core", locked: false, sortable: true },
    ],
    [listFields, relationshipDefinitions, chainedColumnDefinitions, object?.singular_label],
  );
  const defaultVisible = useMemo(
    () => [
      "name",
      ...sharedListFields(object, fields).map((field) => String(field.id)),
      "updated_at",
    ],
    [object, fields],
  );
  const filterIds = useMemo(() => filterDefinitions.map((field) => String(field.id)), [filterDefinitions]);
  const orderedFilters = useMemo(() => {
    const byId = new Map(filterDefinitions.map((field) => [String(field.id), field]));
    return reconcileOrder(filterOrder, filterIds)
      .map((id) => byId.get(id))
      .filter(Boolean);
  }, [filterDefinitions, filterIds, filterOrder]);
  const visibleColumns = columns.filter((column) => column.visible);
  const hiddenSet = useMemo(() => new Set(hiddenFilterIds), [hiddenFilterIds]);

  useEffect(() => {
    if (!listMetadataResolved || !availableColumns.length) return;
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(storageKey));
    } catch {}
    setColumns((current) =>
      reconcileColumns(
        current.length ? current : saved?.columns,
        availableColumns,
        defaultVisible,
        { preserveUnavailableChained: Boolean(chainedColumnsError) },
      ));
    setFilterOrder((current) =>
      reconcileOrder(current.length ? current : saved?.filterOrder, filterIds));
    setHiddenFilterIds((current) => {
      const source = current.length ? current : saved?.hiddenFilterIds;
      return Array.isArray(source) ? source.filter((id) => filterIds.includes(id)) : [];
    });
  }, [
    storageKey,
    availableColumns,
    defaultVisible,
    filterIds,
    listMetadataResolved,
    chainedColumnsError,
  ]);

  useEffect(() => {
    if (!listMetadataResolved || !columns.length) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ columns, filterOrder, hiddenFilterIds }));
    } catch {}
  }, [storageKey, columns, filterOrder, hiddenFilterIds, listMetadataResolved]);

  const {
    views: savedViews,
    viewsLoaded,
    defaultView,
    activeViewId,
    setActiveViewId,
    createView,
    updateView,
    renameView,
    deleteView,
    setDefaultView,
    isSaving: viewSaving,
    viewsError,
    viewsFetching,
    retryViews,
  } = useSavedListViews({
    page: "customObjects",
    memberId: memberInfo?.id,
    tenantId: memberInfo?.tenant_id,
    scopeId: objectId,
    enabled: !!memberInfo?.id,
  });

  const applySavedView = useCallback((view) => {
    if (!listMetadataResolved) {
      // A deliberate selection made while metadata is loading must win over
      // the automatic default-view restoration that runs after metadata arrives.
      restoredViewRef.current = true;
      pendingViewRef.current = view;
      return;
    }
    const saved = view?.filters || {};
    const savedSortField = availableColumns.some((column) =>
      String(column.id) === String(saved.sortField) && column.sortable !== false)
      ? saved.sortField
      : "created_at";
    dispatch({
      type: "replace",
      value: {
        search: typeof saved.search === "string" ? saved.search : "",
        filters: reconcileFilters(saved.filters, filterDefinitions),
        sortField: savedSortField,
        sortDir: saved.sortDir === "asc" ? "asc" : "desc",
        includeArchived: saved.includeArchived === true,
        pageSize: [10, 25, 50, 100].includes(saved.pageSize) ? saved.pageSize : 25,
      },
    });
    if (Array.isArray(view?.columns))
      setColumns(reconcileColumns(view.columns, availableColumns, defaultVisible, {
        preserveUnavailableChained: Boolean(chainedColumnsError),
      }));
    setFilterOrder(reconcileOrder(saved.filterOrder, filterIds));
    setHiddenFilterIds(
      Array.isArray(saved.hiddenFilterIds)
        ? saved.hiddenFilterIds.filter((id) => filterIds.includes(id))
        : [],
    );
    setActiveViewId(view?.id || null);
  }, [
    availableColumns,
    defaultVisible,
    filterDefinitions,
    filterIds,
    listMetadataResolved,
    setActiveViewId,
    chainedColumnsError,
  ]);

  useEffect(() => {
    if (!listMetadataResolved || !pendingViewRef.current) return;
    const view = pendingViewRef.current;
    pendingViewRef.current = null;
    applySavedView(view);
  }, [listMetadataResolved, applySavedView]);

  useEffect(() => {
    if (!viewsLoaded || !listMetadataResolved || restoredViewRef.current || !availableColumns.length) return;
    restoredViewRef.current = true;
    if (defaultView) applySavedView(defaultView);
  }, [viewsLoaded, defaultView, availableColumns.length, applySavedView, listMetadataResolved]);

  const buildViewSnapshot = () => ({
    filters: {
      search: state.search,
      filters: activeRecordFilters(state.filters),
      sortField: state.sortField,
      sortDir: state.sortDir,
      includeArchived: state.includeArchived,
      pageSize: state.pageSize,
      filterOrder,
      hiddenFilterIds,
    },
    columns,
  });

  const updateFilter = (field, patch) => {
    const current = state.filters[field.id] || {
      op: filterOperators(field.field_type)[0][0],
      value: field.field_type === "relationship" ? [] : "",
    };
    dispatch({ type: "filter", id: String(field.id), value: { ...current, ...patch } });
  };
  const doSort = (field) => {
    dispatch({
      type: "patch",
      value: state.sortField === field
        ? { sortDir: state.sortDir === "asc" ? "desc" : "asc" }
        : { sortField: field, sortDir: "asc" },
    });
  };
  const moveItem = (setter, dragged, target) => {
    if (!dragged || dragged === target) return;
    setter((current) => {
      const next = [...current];
      const from = next.findIndex((item) => (typeof item === "string" ? item : item.id) === dragged);
      const to = next.findIndex((item) => (typeof item === "string" ? item : item.id) === target);
      if (from < 0 || to < 0) return current;
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  };
  const reset = () => {
    dispatch({ type: "reset" });
    setFilterOrder(filterIds);
    setHiddenFilterIds([]);
    setColumns(reconcileColumns([], availableColumns, defaultVisible));
    setActiveViewId(null);
  };

  const exportRecords = useMutation({
    mutationFn: async () => {
      const params = new URLSearchParams(buildRecordQueryString(state, {
        page: 1,
        pageSize: 1000,
        relationshipColumns: requestedRelationshipColumns,
        chainedColumns: requestedChainedColumns,
      }));
      const rows = [];
      let exportPage = 1;
      let expected = 0;
      do {
        params.set("page", String(exportPage));
        const result = await request(`/api/custom-objects/${objectId}/export?${params}`);
        const pageRows = result.data || [];
        rows.push(...pageRows);
        expected = result.total || rows.length;
        exportPage += 1;
        if (pageRows.length === 0 && rows.length < expected)
          throw new Error("Export stopped because the server returned an incomplete page.");
      } while (rows.length < expected);
      return rows;
    },
    onSuccess: (rows) => {
      const cells = (record) => visibleColumns.map((column) => {
        if (column.id === "name") return record.display_value;
        if (column.id === "updated_at")
          return record.updated_at ? new Date(record.updated_at).toLocaleDateString() : "";
        if (column.kind === "relationship")
          return boundedLabels(relationshipValuesFor(record, column), 3);
        if (column.kind === "chained")
          return boundedLabels(chainedValuesFor(record, column), 3);
        return formatRecordValue(column, record.data?.[column.name], countriesByCode);
      });
      const csv = [
        visibleColumns.map((column) => csvCell(column.label)).join(","),
        ...rows.map((record) => cells(record).map(csvCell).join(",")),
      ].join("\r\n");
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${object.object_key || "custom-object"}-records.csv`;
      link.click();
      URL.revokeObjectURL(url);
      toast.success(`${rows.length} record${rows.length === 1 ? "" : "s"} exported`);
    },
    onError: (error) => toast.error(error.message),
  });

  if (objectQuery.isLoading || fieldsQuery.isLoading)
    return <Workspace object={{ id: objectId }}><Loader2 className="mx-auto mt-24 h-8 w-8 animate-spin" /></Workspace>;
  const schemaError = objectQuery.error || fieldsQuery.error;
  if (schemaError?.status === 403
    || (recordsQuery.error?.status === 403 && !requestedChainedColumns.length))
    return <Workspace object={{ id: objectId }}><PageState title="Permission denied" message="You do not have permission to view these records." /></Workspace>;
  if (schemaError)
    return <Workspace object={{ id: objectId }}><PageState title="Records could not be loaded" message={schemaError.message} retry={() => { objectQuery.refetch(); fieldsQuery.refetch(); }} /></Workspace>;

  const canCreate = object?.status === "active" && capability(object, "create_records");
  const shownFilters = orderedFilters.filter((field) =>
    !hiddenSet.has(String(field.id))
    && (!filterSearch.trim() || field.label.toLowerCase().includes(filterSearch.toLowerCase())));
  const hasActiveQuery = Boolean(
    state.search || Object.keys(activeRecordFilters(state.filters)).length || state.includeArchived,
  );

  return (
    <main className="min-h-screen bg-slate-50">
      <div className="flex h-screen min-w-0 overflow-hidden max-md:h-auto max-md:overflow-visible">
        <aside className={`flex shrink-0 flex-col border-r border-slate-200 bg-white transition-all duration-300 ease-in-out ${sidebarCollapsed ? "w-0 overflow-hidden" : "w-72 max-md:w-full"}`}>
          <div className="w-72 max-md:w-full border-b p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-semibold"><SlidersHorizontal className="h-4 w-4" />Filters</h2>
              <div className="flex">
                <Button variant="ghost" size="sm" className="h-8 px-2" onClick={reset}>
                  <RotateCcw className="mr-1 h-3.5 w-3.5" />Reset
                </Button>
                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setSidebarCollapsed(true)} aria-label="Collapse filters">
                  <PanelLeftClose className="h-4 w-4" />
                </Button>
              </div>
            </div>
            {viewsError ? (
              <div role="alert" className="space-y-2 text-sm text-red-700" data-testid="custom-object-views-error">
                <p>Saved views could not be loaded.</p>
                <Button variant="outline" size="sm" onClick={() => retryViews()} disabled={viewsFetching}>
                  {viewsFetching ? "Retrying…" : "Retry saved views"}
                </Button>
              </div>
            ) : !viewsLoaded ? (
              <p role="status" className="text-xs text-slate-500">Loading saved views…</p>
            ) : <SavedViewSwitcher
              views={savedViews} activeViewId={activeViewId} isSaving={viewSaving}
              onApplyView={applySavedView} onClearView={reset}
              onCreateView={(name, options) => createView(name, buildViewSnapshot(), options).then((view) => setActiveViewId(view.id))}
              onUpdateView={(view) => updateView(view.id, buildViewSnapshot())}
              onRenameView={(view, name) => renameView(view.id, name)}
              onDeleteView={(view) => deleteView(view.id)}
              onSetDefault={setDefaultView} testIdPrefix="custom-object-view"
            />}
            <div className="relative mt-3">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <Input className="h-8 pl-8 text-xs" placeholder="Search filters..." value={filterSearch} onChange={(event) => setFilterSearch(event.target.value)} />
            </div>
          </div>
          <ScrollArea className="min-h-0 flex-1">
            <div className="space-y-3 p-3">
              {shownFilters.map((field) => {
                const current = state.filters[field.id] || {
                  op: filterOperators(field.field_type)[0][0],
                  value: field.field_type === "relationship" ? [] : "",
                };
                const emptyOp = ["is_empty", "is_not_empty"].includes(current.op);
                return (
                  <div
                    key={field.id} draggable
                    onDragStart={() => setDraggedFilter(String(field.id))}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={() => moveItem(setFilterOrder, draggedFilter, String(field.id))}
                    className="rounded-md border bg-white p-2"
                  >
                    <div className="mb-1.5 flex items-center gap-1">
                      <GripVertical className="h-3.5 w-3.5 cursor-grab text-slate-300" />
                      <Label className="min-w-0 flex-1 truncate text-[11px]">{field.label}</Label>
                      <FilterOperatorMenu
                        operators={filterOperators(field.field_type).map(([value, label]) => ({ value, label }))}
                        value={current.op} onChange={(op) => updateFilter(field, { op })}
                      />
                      <button type="button" onClick={() => setHiddenFilterIds((ids) => [...new Set([...ids, String(field.id)])])} aria-label={`Hide ${field.label}`}>
                        <EyeOff className="h-3.5 w-3.5 text-slate-400" />
                      </button>
                    </div>
                    {!emptyOp && <FilterValue field={field} objectId={objectId} value={current.value} onChange={(value) => updateFilter(field, { value })} />}
                  </div>
                );
              })}
              {hiddenFilterIds.length > 0 && (
                <div className="border-t pt-3">
                  <p className="mb-2 text-[11px] font-medium text-slate-500">Hidden filters</p>
                  {orderedFilters.filter((field) => hiddenSet.has(String(field.id))).map((field) => (
                    <button key={field.id} type="button" className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs hover:bg-slate-50"
                      onClick={() => setHiddenFilterIds((ids) => ids.filter((id) => id !== String(field.id)))}>
                      <Eye className="h-3.5 w-3.5" />{field.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </ScrollArea>
          <Button type="button" className="m-3 shrink-0 md:hidden" onClick={() => setSidebarCollapsed(true)} data-testid="button-show-results">Show results</Button>
        </aside>
        <section className={`flex min-w-0 flex-1 flex-col overflow-hidden max-md:overflow-visible ${sidebarCollapsed ? "" : "max-md:hidden"}`}>
          <header className="flex flex-col gap-4 border-b border-slate-200 bg-white px-4 py-4 sm:flex-row sm:items-end sm:justify-between md:px-6">
            <div className="min-w-0">
              {!isFeatureExcluded("admin.data-studio") && (
                <Link
                  to={`/CustomObjectsAdmin/${object.id}`}
                  className="mb-2 inline-flex items-center text-sm font-medium text-slate-600 hover:text-slate-900"
                >
                  <ArrowLeft className="mr-2 h-4 w-4" />
                  Object setup
                </Link>
              )}
              <h1 className="truncate text-xl font-semibold tracking-tight text-slate-950">{object.plural_label}</h1>
              <p className="mt-1 text-sm text-slate-600">Manage {object.plural_label.toLowerCase()} records.</p>
            </div>
            {canCreate && (
              <Button className="shrink-0" asChild><Link to={`${recordsPath(objectId)}/new`}><Plus className="mr-2 h-4 w-4" />Add {object.singular_label}</Link></Button>
            )}
          </header>
          <div className="flex flex-wrap items-center gap-2 border-b p-3">
            {sidebarCollapsed && (
              <Button variant="outline" size="icon" className="max-md:w-auto max-md:gap-2 max-md:px-3" onClick={() => setSidebarCollapsed(false)} aria-label="Open filters"><PanelLeft className="h-4 w-4" /><span className="md:hidden">Filters</span></Button>
            )}
            <form className="flex min-w-[220px] flex-1" onSubmit={(event) => {
              event.preventDefault();
              dispatch({ type: "patch", value: { search: state.searchInput.trim() } });
            }}>
              <Input className="rounded-r-none" value={state.searchInput} placeholder={`Search ${object.plural_label.toLowerCase()}...`}
                onChange={(event) => dispatch({ type: "patch", keepPage: true, value: { searchInput: event.target.value } })} />
              <Button type="submit" variant="outline" className="rounded-l-none border-l-0" aria-label="Search"><Search className="h-4 w-4" /></Button>
            </form>
            <label className="flex items-center gap-2 text-xs"><Switch checked={state.includeArchived}
              onCheckedChange={(includeArchived) => dispatch({ type: "patch", value: { includeArchived } })} />Archived</label>
            {capability(object, "export_records") && (
              <Button variant="outline" disabled={exportRecords.isPending} onClick={() => exportRecords.mutate()}>
                {exportRecords.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}Export
              </Button>
            )}
            <Dialog open={columnsOpen} onOpenChange={setColumnsOpen}>
              <DialogTrigger asChild><Button variant="outline"><Columns3 className="mr-2 h-4 w-4" />Columns</Button></DialogTrigger>
              <DialogContent>
                <DialogHeader><DialogTitle>Configure columns</DialogTitle></DialogHeader>
                {chainedColumnsError && (
                  <div
                    data-testid="chained-columns-warning"
                    className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
                  >
                    Chained relationship columns could not be refreshed. Your saved choices are retained;
                    hide unavailable chained columns to recover the list.
                    {typeof chainedColumnsError === "string" && ` ${chainedColumnsError}`}
                  </div>
                )}
                <ScrollArea className="max-h-80">
                  <div className="space-y-1 pr-3">
                    {columns.map((column) => (
                      <div key={column.id} draggable={!column.locked} onDragStart={() => setDraggedColumn(column.id)}
                        onDragOver={(event) => event.preventDefault()} onDrop={() => moveItem(setColumns, draggedColumn, column.id)}
                        className="flex items-center gap-2 rounded border p-2 text-sm">
                        <GripVertical className="h-4 w-4 text-slate-300" />
                        <Checkbox checked={column.visible} disabled={column.locked}
                          onCheckedChange={(visible) => setColumns((items) => items.map((item) => item.id === column.id ? { ...item, visible: visible === true } : item))} />
                        <span className="flex-1">{column.label}</span>
                        {column.kind === "relationship" && <Badge variant="outline">Relationship</Badge>}
                        {column.kind === "chained" && <Badge variant="outline">Chained relationship</Badge>}
                      </div>
                    ))}
                  </div>
                </ScrollArea>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setColumns(reconcileColumns([], availableColumns, defaultVisible))}>Reset</Button>
                  <Button onClick={() => setColumnsOpen(false)}>Done</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
          {recordsQuery.isLoading ? (
            <div className="grid h-80 place-items-center"><Loader2 className="h-7 w-7 animate-spin text-slate-400" /></div>
          ) : recordsQuery.error ? (
            <div className="py-16 text-center">
              <p className="font-medium text-rose-700">Records could not be loaded</p>
              <p className="mt-1 text-sm text-slate-600">{recordsQuery.error.message}</p>
              {requestedChainedColumns.length > 0 && (
                <p className="mt-2 text-sm text-slate-600">
                  A selected chained relationship column may no longer be available. Open Columns and hide it, then retry.
                </p>
              )}
              <Button variant="outline" className="mt-4" onClick={reset}>Clear search and filters</Button>
            </div>
          ) : records.length === 0 ? (
            <div className="py-20 text-center">
              <h2 className="font-semibold">No records found</h2>
              <p className="mt-1 text-sm text-slate-500">{hasActiveQuery ? "Try changing your search or filters." : `Add the first ${object.singular_label.toLowerCase()} when you are ready.`}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-sm">
                <thead className="border-b bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>{visibleColumns.map((column) => (
                    <th key={column.id} className="whitespace-nowrap px-4 py-3">
                      {column.sortable
                        ? <SortableHeader field={column.kind === "field" ? column.id : column.id} sortField={state.sortField} sortDir={state.sortDir} onSort={doSort}>{column.label}</SortableHeader>
                        : column.label}
                    </th>
                  ))}</tr>
                </thead>
                <tbody>{records.map((record) => (
                  <tr key={record.id} className="border-b last:border-0 hover:bg-slate-50">
                    {visibleColumns.map((column) => {
                      let value;
                      if (column.id === "name") value = <><Link className="font-medium text-blue-700 hover:underline" to={`${recordsPath(objectId)}/${record.id}`}>{record.display_value}</Link>{record.archived_at && <Badge variant="outline" className="ml-2">Archived</Badge>}</>;
                      else if (column.id === "updated_at") value = record.updated_at ? new Date(record.updated_at).toLocaleDateString() : "—";
                      else if (column.kind === "relationship") value = boundedLabels(relationshipValuesFor(record, column), 3);
                       else if (column.kind === "chained") value = boundedLabels(chainedValuesFor(record, column), 3);
                      else if (column.field_type === "file") value = <CustomFieldFileDisplay value={fileDisplayValue(record.data?.[column.name])} fieldId={`object-list-${record.id}-${column.id}`} compact />;
                      else value = formatRecordValue(column, record.data?.[column.name], countriesByCode);
                      return <td key={column.id} className="max-w-[280px] px-4 py-3 text-slate-600">
                        {column.field_type === "file" ? value : <span className="line-clamp-2" title={typeof value === "string" ? value : undefined}>{value}</span>}
                      </td>;
                    })}
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4 text-sm">
            <span className="text-slate-500">{total} record{total === 1 ? "" : "s"}</span>
            <div className="flex items-center gap-2">
              <Select value={String(state.pageSize)} onValueChange={(value) => dispatch({ type: "patch", value: { pageSize: Number(value) } })}>
                <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
                <SelectContent>{[10, 25, 50, 100].map((size) => <SelectItem key={size} value={String(size)}>{size} / page</SelectItem>)}</SelectContent>
              </Select>
              <Button size="icon" variant="outline" disabled={state.page <= 1} onClick={() => dispatch({ type: "page", value: state.page - 1 })}><ChevronLeft className="h-4 w-4" /></Button>
              <span>Page {state.page} of {pages}</span>
              <Button size="icon" variant="outline" disabled={state.page >= pages} onClick={() => dispatch({ type: "page", value: state.page + 1 })}><ChevronRight className="h-4 w-4" /></Button>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

function LegacyCustomObjectRecordList() {
  const { objectId } = useParams();
  const { memberInfo, organizationInfo, isFeatureExcluded } = useMemberAccess();
  const { objectQuery, fieldsQuery, object, fields } = useSchema(objectId);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [search, setSearch] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [sortField, setSortField] = useState("created_at");
  const [sortDir, setSortDir] = useState("desc");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [filters, setFilters] = useState({});
  const [columnsOpen, setColumnsOpen] = useState(false);
  const tenantKey =
    memberInfo?.tenant_id || organizationInfo?.tenant_id || memberInfo?.organization_id;
  const storageKey = `custom-object-columns:${tenantKey || "object"}:${objectId}`;
  const [visibleIds, setVisibleIds] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(storageKey)) || null;
    } catch {
      return null;
    }
  });
  const activeFields = readableFields(fields);
  useEffect(() => {
    if (!visibleIds && activeFields.length)
      setVisibleIds(sharedListFields(object, fields).map((field) => field.id));
  }, [fieldsQuery.data, object]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (visibleIds) localStorage.setItem(storageKey, JSON.stringify(visibleIds));
  }, [storageKey, visibleIds]);
  const queryString = useMemo(() => {
    const appliedFilters = Object.fromEntries(
      Object.entries(filters).filter(
        ([, filter]) =>
          ["is_empty", "is_not_empty"].includes(filter.op) ||
          filter.value === false ||
          (Array.isArray(filter.value)
            ? filter.value.length > 0
            : String(filter.value ?? "").trim() !== ""),
      ),
    );
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(pageSize),
      search,
      sortField,
      sortDir,
      includeArchived: String(includeArchived),
      filters: JSON.stringify(appliedFilters),
    });
    return params.toString();
  }, [page, pageSize, search, sortField, sortDir, includeArchived, filters]);
  const recordsQuery = useQuery({
    queryKey: ["custom-object-records", objectId, queryString],
    queryFn: () => request(`/api/custom-objects/${objectId}/records?${queryString}`),
    enabled: !!object && !objectQuery.error && !fieldsQuery.error,
    retry: false,
  });
  const records = recordsQuery.data?.data || [];
  const total = recordsQuery.data?.total || 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const visibleFields = activeFields.filter((field) => visibleIds?.includes(field.id));
  const canCreate =
    object?.status === "active" &&
    capability(object, "create_records");
  const exportRecords = useMutation({
    mutationFn: async () => {
      const exportParams = new URLSearchParams(queryString);
      exportParams.set("page", "1");
      exportParams.set("pageSize", "1000");
      const first = await request(`/api/custom-objects/${objectId}/export?${exportParams}`);
      const allRows = [...(first.data || [])];
      const total = first.total || allRows.length;
      const pages = Math.ceil(total / 1000);
      for (let exportPage = 2; exportPage <= pages; exportPage += 1) {
        exportParams.set("page", String(exportPage));
        const next = await request(`/api/custom-objects/${objectId}/export?${exportParams}`);
        allRows.push(...(next.data || []));
      }
      return { ...first, data: allRows, total };
    },
    onSuccess: (payload) => {
      const columns = payload.columns || [];
      const rows = payload.data || [];
      const csv = [
        ["Name", ...columns.map((column) => column.label || column.key)].map(csvCell).join(","),
        ...rows.map((record) => [
          record.display_value,
          ...columns.map((column) => record.data?.[column.key]),
        ].map(csvCell).join(",")),
      ].join("\r\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${object.object_key || "custom-object"}-records.csv`;
      link.click();
      URL.revokeObjectURL(url);
      toast.success(`${rows.length} record${rows.length === 1 ? "" : "s"} exported`);
    },
    onError: (error) => toast.error(error.message),
  });
  const updateFilter = (field, patch) => {
    setPage(1);
    setFilters((current) => ({
      ...current,
      [field.id]: { op: filterOperators(field.field_type)[0][0], value: "", ...current[field.id], ...patch },
    }));
  };
  const doSort = (field) => {
    setPage(1);
    if (sortField === field) setSortDir((current) => (current === "asc" ? "desc" : "asc"));
    else {
      setSortField(field);
      setSortDir("asc");
    }
  };
  if (objectQuery.isLoading || fieldsQuery.isLoading)
    return <Workspace object={{ id: objectId }}><Loader2 className="mx-auto mt-24 h-8 w-8 animate-spin" /></Workspace>;
  const schemaError = objectQuery.error || fieldsQuery.error;
  if (schemaError?.status === 403 || recordsQuery.error?.status === 403)
    return <Workspace object={{ id: objectId }}><PageState title="Permission denied" message="You do not have permission to view these records." /></Workspace>;
  if (schemaError)
    return <Workspace object={{ id: objectId }}><PageState title="Records could not be loaded" message={schemaError.message} retry={() => { objectQuery.refetch(); fieldsQuery.refetch(); }} /></Workspace>;
  return (
    <Workspace
      object={object}
      showBackLink={!isFeatureExcluded("admin.data-studio")}
    >
      <header className="mb-6 flex flex-col gap-4 border-b pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-slate-950">{object.plural_label}</h1>
          <p className="mt-1 text-sm text-slate-600">Manage {object.plural_label.toLowerCase()} records.</p>
        </div>
        {canCreate && (
          <Button asChild><Link to={`${recordsPath(objectId)}/new`}><Plus className="mr-2 h-4 w-4" />Add {object.singular_label}</Link></Button>
        )}
      </header>
      <Card>
        <CardContent className="p-0">
          <div className="flex flex-wrap items-center gap-3 border-b p-4">
            <form
              className="flex min-w-[240px] flex-1"
              onSubmit={(event) => { event.preventDefault(); setPage(1); setSearch(searchInput.trim()); }}
            >
              <Input value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder={`Search ${object.plural_label.toLowerCase()}`} className="rounded-r-none" />
              <Button type="submit" variant="outline" className="rounded-l-none border-l-0" aria-label="Search"><Search className="h-4 w-4" /></Button>
            </form>
            <div className="flex items-center gap-2 text-sm"><Switch checked={includeArchived} onCheckedChange={(checked) => { setPage(1); setIncludeArchived(checked); }} />Show archived</div>
            {capability(object, "export_records") && (
              <Button variant="outline" disabled={exportRecords.isPending} onClick={() => exportRecords.mutate()}>
                {exportRecords.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
                Export
              </Button>
            )}
            <Dialog open={columnsOpen} onOpenChange={setColumnsOpen}>
              <DialogTrigger asChild><Button variant="outline"><Columns3 className="mr-2 h-4 w-4" />Columns</Button></DialogTrigger>
              <DialogContent>
                <DialogHeader><DialogTitle>Visible columns</DialogTitle></DialogHeader>
                <div className="max-h-80 space-y-3 overflow-auto py-2">
                  {activeFields.map((field) => (
                    <label key={field.id} className="flex items-center gap-3 text-sm">
                      <Checkbox checked={visibleIds?.includes(field.id)} onCheckedChange={(checked) => setVisibleIds((current = []) => checked ? [...new Set([...current, field.id])] : current.filter((id) => id !== field.id))} />
                      {field.label}{field.is_active === false && <Badge variant="outline">Archived field</Badge>}
                    </label>
                  ))}
                </div>
                <DialogFooter><Button onClick={() => setColumnsOpen(false)}>Done</Button></DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
          <div className="flex flex-wrap gap-2 border-b bg-slate-50/70 p-3">
            {activeFields.map((field) =>
              filters[field.id] ? (
                <div key={field.id} className="flex flex-wrap items-center gap-2 rounded-md border bg-white p-2">
                  <span className="text-xs font-semibold">{field.label}</span>
                  <Select value={filters[field.id].op} onValueChange={(op) => updateFilter(field, { op })}>
                    <SelectTrigger className="h-8 w-36"><SelectValue /></SelectTrigger>
                    <SelectContent>{filterOperators(field.field_type).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
                  </Select>
                  <FilterValue field={field} value={filters[field.id].value} onChange={(value) => updateFilter(field, { value })} />
                  <Button size="icon" variant="ghost" onClick={() => setFilters((current) => { const next = { ...current }; delete next[field.id]; return next; })}><X className="h-4 w-4" /></Button>
                </div>
              ) : null,
            )}
            <Select onValueChange={(id) => updateFilter(activeFields.find((field) => field.id === id), {})}>
              <SelectTrigger className="h-9 w-44"><SelectValue placeholder="Add filter" /></SelectTrigger>
              <SelectContent>{activeFields.filter((field) => !filters[field.id] && field.field_type !== "file").map((field) => <SelectItem key={field.id} value={field.id}>{field.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {recordsQuery.isLoading ? (
            <div className="grid h-52 place-items-center"><Loader2 className="h-7 w-7 animate-spin text-slate-400" /></div>
          ) : recordsQuery.error ? (
            <div className="py-12 text-center">
              <p className="font-medium text-rose-700">Records could not be loaded</p>
              <p className="mt-1 text-sm text-slate-600">{recordsQuery.error.message}</p>
              <Button
                variant="outline"
                className="mt-4"
                onClick={() => {
                  setFilters({});
                  setSearch("");
                  setSearchInput("");
                }}
              >
                Clear search and filters
              </Button>
            </div>
          ) : records.length === 0 ? (
            <div className="py-16 text-center"><h2 className="font-semibold">No records found</h2><p className="mt-1 text-sm text-slate-500">{search || Object.keys(filters).length ? "Try changing your search or filters." : `Add the first ${object.singular_label.toLowerCase()} when you are ready.`}</p></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-sm">
                <thead className="border-b bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-3"><span>Name</span></th>
                    {visibleFields.map((field) => <th key={field.id} className="px-4 py-3"><SortableHeader field={field.id} sortField={sortField} sortDir={sortDir} onSort={doSort}>{field.label}</SortableHeader></th>)}
                    <th className="px-4 py-3"><SortableHeader field="updated_at" sortField={sortField} sortDir={sortDir} onSort={doSort}>Updated</SortableHeader></th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((record) => (
                    <tr key={record.id} className="border-b last:border-0 hover:bg-slate-50">
                      <td className="px-4 py-3 font-medium"><Link className="text-blue-700 hover:underline" to={`${recordsPath(objectId)}/${record.id}`}>{record.display_value}</Link>{record.archived_at && <Badge variant="outline" className="ml-2">Archived</Badge>}</td>
                      {visibleFields.map((field) => (
                        <td key={field.id} className="max-w-[260px] px-4 py-3 text-slate-600">
                          {field.field_type === "file"
                            ? <CustomFieldFileDisplay value={fileDisplayValue(record.data?.[field.name])} fieldId={`object-record-${record.id}-${field.id}`} compact />
                            : <span className="line-clamp-2">{formatRecordValue(field, record.data?.[field.name], countriesByCode)}</span>}
                        </td>
                      ))}
                      <td className="whitespace-nowrap px-4 py-3 text-slate-500">{record.updated_at ? new Date(record.updated_at).toLocaleDateString() : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4 text-sm">
            <span className="text-slate-500">{total} record{total === 1 ? "" : "s"}</span>
            <div className="flex items-center gap-2">
              <Select value={String(pageSize)} onValueChange={(value) => { setPageSize(Number(value)); setPage(1); }}><SelectTrigger className="w-24"><SelectValue /></SelectTrigger><SelectContent>{[10, 25, 50, 100].map((size) => <SelectItem key={size} value={String(size)}>{size} / page</SelectItem>)}</SelectContent></Select>
              <Button size="icon" variant="outline" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}><ChevronLeft className="h-4 w-4" /></Button>
              <span>Page {page} of {pages}</span>
              <Button size="icon" variant="outline" disabled={page >= pages} onClick={() => setPage((value) => value + 1)}><ChevronRight className="h-4 w-4" /></Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </Workspace>
  );
}

/*function MultiValueControl({ field, value, onChange, countries = false }) {
  const selected = arrayValue(value);
  const options = countries
    ? (field.all_countries !== false ? COUNTRIES : COUNTRIES.filter((item) => arrayValue(field.selected_countries).includes(item.code))).map((item) => ({ value: item.code, label: item.name }))
    : optionValues(field);
  if (field.field_type === "list") {
    return <Textarea value={selected.join("\n")} onChange={(event) => onChange(event.target.value.split("\n").map((item) => item.trim()).filter(Boolean))} placeholder="One value per line" />;
  }
  return (
    <div className="grid gap-2 rounded-md border p-3 sm:grid-cols-2">
      {options.map((option) => (
        <label key={option.value} className="flex items-center gap-2 text-sm">
          <Checkbox checked={selected.includes(option.value)} onCheckedChange={(checked) => onChange(checked ? [...selected, option.value] : selected.filter((item) => item !== option.value))} />
          {option.label}
        </label>
      ))}
    </div>
  );
}

function FieldControl({ field, value, onChange, disabled = false }) {
  const type = field.field_type;
  if (type === "file")
    return <CustomFieldFileUpload fieldId={field.id} formId={field.custom_object_id} value={fileDisplayValue(value)} onChange={onChange} allowedTypes={field.allowed_file_types} publicAccess={field.public_access} disabled={disabled} />;
  if (type === "textarea")
    return <Textarea disabled={disabled} minLength={field.min_length ?? undefined} maxLength={field.max_length ?? undefined} value={value ?? ""} onChange={(event) => onChange(event.target.value)} />;
  if (["picklist", "countries", "list"].includes(type))
    return <MultiValueControl field={field} value={value} onChange={onChange} countries={type === "countries"} />;
  if (type === "boolean")
    return <div className="flex items-center gap-2"><Switch disabled={disabled} checked={value === true || value === "true"} onCheckedChange={onChange} /><span className="text-sm">{value === true || value === "true" ? "Yes" : "No"}</span></div>;
  if (["dropdown", "country"].includes(type)) {
    const options = type === "country"
      ? (field.all_countries !== false ? COUNTRIES : COUNTRIES.filter((item) => arrayValue(field.selected_countries).includes(item.code))).map((item) => ({ value: item.code, label: item.name }))
      : optionValues(field);
    return <Select disabled={disabled} value={value || undefined} onValueChange={onChange}><SelectTrigger><SelectValue placeholder="Choose an option" /></SelectTrigger><SelectContent>{options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent></Select>;
  }
  return <Input disabled={disabled} type={type === "email" ? "email" : type === "url" ? "url" : type === "date" ? "date" : ["number", "decimal"].includes(type) ? "number" : "text"} step={type === "decimal" ? "any" : type === "number" ? "1" : undefined} minLength={field.min_length ?? undefined} maxLength={field.max_length ?? undefined} value={value ?? ""} onChange={(event) => onChange(event.target.value)} />;
}
*/

export function CustomObjectRecordForm() {
  const { objectId, recordId } = useParams();
  const editing = Boolean(recordId);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { objectQuery, fieldsQuery, object, fields } = useSchema(objectId);
  const recordQuery = useQuery({
    queryKey: ["custom-object-record", objectId, recordId],
    queryFn: () => request(`/api/custom-objects/${objectId}/records/${recordId}`),
    enabled: editing,
    retry: false,
  });
  const activeFields = readableFields(fields);
  const editableFields = writableFields(fields);
  const [values, setValues] = useState({});
  const [errors, setErrors] = useState({});
  const [permissionDenied, setPermissionDenied] = useState(false);
  useEffect(() => {
    if (editing && recordQuery.data) setValues(recordQuery.data.data || {});
    if (!editing && activeFields.length)
      setValues(Object.fromEntries(activeFields.map((field) => [field.name, field.field_type === "country" ? field.default_country || "" : field.field_type === "countries" ? arrayValue(field.default_countries) : field.field_type === "boolean" ? false : ""])));
  }, [editing, recordQuery.data, fieldsQuery.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useMutation({
    mutationFn: (payload) => request(
      editing ? `/api/custom-objects/${objectId}/records/${recordId}` : `/api/custom-objects/${objectId}/records`,
      { method: editing ? "PATCH" : "POST", body: JSON.stringify(payload) },
    ),
    onSuccess: (record) => {
      qc.invalidateQueries({ queryKey: ["custom-object-records", objectId] });
      toast.success(`${object.singular_label} ${editing ? "updated" : "created"}`);
      navigate(`${recordsPath(objectId)}/${record.id || recordId}`);
    },
    onError: (error) => {
      if (error.status === 403) setPermissionDenied(true);
      if (Array.isArray(error.details))
        setErrors(Object.fromEntries(error.details.filter((item) => item.field).map((item) => [item.field, item.message])));
      toast.error(error.message);
    },
  });
  const loading = objectQuery.isLoading || fieldsQuery.isLoading || (editing && recordQuery.isLoading);
  const error = objectQuery.error || fieldsQuery.error || recordQuery.error;
  if (loading) return <Workspace object={{ id: objectId }} backToRecords><Loader2 className="mx-auto mt-24 h-8 w-8 animate-spin" /></Workspace>;
  if (error?.status === 403) return <Workspace object={{ id: objectId }} backToRecords><PageState title="Permission denied" message={`You do not have permission to ${editing ? "edit" : "create"} this record.`} /></Workspace>;
  if (permissionDenied) return <Workspace object={object} backToRecords><PageState title="Permission denied" message={`You do not have permission to ${editing ? "edit" : "create"} this record.`} /></Workspace>;
  if (error) return <Workspace object={{ id: objectId }} backToRecords><PageState title="Form could not be loaded" message={error.message} /></Workspace>;
  if (!capability(object, editing ? "edit_records" : "create_records"))
    return <Workspace object={object} backToRecords><PageState title="Permission denied" message={`You do not have permission to ${editing ? "edit" : "create"} this record.`} /></Workspace>;
  if (object.status !== "active" && !editing) return <Workspace object={object} backToRecords><PageState title="Records cannot be added" message="Only active custom objects accept new records." /></Workspace>;
  const submit = (event) => {
    event.preventDefault();
    const nextErrors = validateRecordValues(editableFields, values, { partial: editing });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    save.mutate(buildRecordPayload(editableFields, values, { partial: editing }));
  };
  return (
    <Workspace object={object} backToRecords>
      <div className="mx-auto max-w-3xl">
        <h1 className="mb-5 text-3xl font-semibold">{editing ? `Edit ${recordQuery.data.display_value}` : `Add ${object.singular_label}`}</h1>
        <Card><CardContent className="p-6">
          <form onSubmit={submit} className="space-y-6">
            {activeFields.map((field) => (
              <div key={field.id}>
                <Label htmlFor={`field-${field.id}`}>{field.label}{field.is_required && <span className="ml-1 text-rose-600">*</span>}</Label>
                <div className="mt-2"><RecordFieldControl disabled={fieldAccess(field) !== "write"} field={field} value={values[field.name]} onChange={(value) => { setValues((current) => ({ ...current, [field.name]: value })); setErrors((current) => ({ ...current, [field.name]: undefined })); }} /></div>
                {errors[field.name] && <p className="mt-1 text-sm text-rose-600">{errors[field.name]}</p>}
              </div>
            ))}
            {activeFields.length === 0 && <p className="text-sm text-slate-600">This object has no active fields.</p>}
            <div className="flex justify-end gap-3 border-t pt-5">
              <Button type="button" variant="outline" onClick={() => navigate(-1)}>Cancel</Button>
              <Button type="submit" disabled={save.isPending || !editableFields.length}>{save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save {object.singular_label}</Button>
            </div>
          </form>
        </CardContent></Card>
      </div>
    </Workspace>
  );
}

export function CustomObjectRecordDetail() {
  const { objectId, recordId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { objectQuery, fieldsQuery, object, fields } = useSchema(objectId);
  const recordQuery = useQuery({
    queryKey: ["custom-object-record", objectId, recordId],
    queryFn: () => request(`/api/custom-objects/${objectId}/records/${recordId}`),
    retry: false,
  });
  const relationshipsQuery = useRelatedRecordDefinitions({
    objectId,
    recordId,
    enabled: Boolean(recordId),
    includeArchived: Boolean(recordQuery.data?.archived_at || object?.status === "archived"),
  });
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [archiveDenied, setArchiveDenied] = useState(false);
  const [archiveDependents, setArchiveDependents] = useState(null);
  const archive = useMutation({
    mutationFn: ({ confirm = false } = {}) => request(`/api/custom-objects/${objectId}/records/${recordId}`, { method: "DELETE", body: JSON.stringify(archiveCascadeBody(reason, confirm ? archiveDependents : null)) }),
    onSuccess: () => {
      const cascaded = archiveDependents?.total || 0;
      toast.success(cascaded ? `${object.singular_label} and ${cascaded} dependent record${cascaded === 1 ? "" : "s"} archived` : `${object.singular_label} archived`);
      setArchiveDependents(null);
      qc.invalidateQueries({ queryKey: ["custom-object-records"] });
      qc.invalidateQueries({ queryKey: ["custom-object-record"] });
      qc.invalidateQueries({ queryKey: ["record-relationships"] });
      qc.invalidateQueries({ queryKey: ["related-record-definitions"] });
      qc.invalidateQueries({ queryKey: ["relationship-entity-picker"] });
      qc.invalidateQueries({ queryKey: ["custom-objects"] });
      recordQuery.refetch();
      setArchiveOpen(false);
    },
    onError: (error) => {
      const dependents = archiveDependentsFromError(error);
      if (dependents) {
        setArchiveDependents(dependents);
        return;
      }
      if (error.status === 403) {
        setArchiveDenied(true);
        setArchiveOpen(false);
      }
      toast.error(error.message);
    },
  });
  const setArchiveDialogOpen = (open) => {
    if (archive.isPending) return;
    setArchiveOpen(open);
    if (!open) setArchiveDependents(null);
  };
  const loading = objectQuery.isLoading || fieldsQuery.isLoading || recordQuery.isLoading;
  const error = objectQuery.error || fieldsQuery.error || recordQuery.error;
  if (loading) return <Workspace object={{ id: objectId }} backToRecords><Loader2 className="mx-auto mt-24 h-8 w-8 animate-spin" /></Workspace>;
  if (error?.status === 403) return <Workspace object={{ id: objectId }} backToRecords><PageState title="Permission denied" message="You do not have permission to view this record." /></Workspace>;
  if (error) return <Workspace object={{ id: objectId }} backToRecords><PageState title="Record could not be loaded" message={error.message} retry={recordQuery.refetch} /></Workspace>;
  const record = recordQuery.data;
  const layout = customObjectDetailLayout(object, fields, relationshipsQuery.panels);
  const presentation = objectPresentation(object);
  const visibility = evaluateCustomObjectVisibility(
    presentation.detail?.visibility_rules || presentation.visibility_rules,
    record,
    fields,
  );
  const unplacedRelationships = unplacedRelationshipPanels(layout, relationshipsQuery.panels);
  const backTo = relationshipBackPath(location.state, recordsPath(objectId));
  const canEdit =
    !record.archived_at && capability(record.capabilities ? record : object, "edit_records");
  const canArchive =
    !record.archived_at &&
    !archiveDenied &&
    capability(record.capabilities ? record : object, "archive_records");
  return (
    <Workspace object={object} backToRecords backTo={backTo}>
      <div className="mx-auto max-w-6xl">
        <header className="mb-5 flex flex-wrap items-start justify-between gap-4 border-b pb-5">
          <div><div className="flex items-center gap-2"><h1 className="text-3xl font-semibold">{record.display_value}</h1>{record.archived_at && <Badge variant="outline">Archived</Badge>}</div><p className="mt-2 text-sm text-slate-500">Updated {record.updated_at ? new Date(record.updated_at).toLocaleString() : "—"}</p></div>
          <div className="flex gap-2">
            {canEdit && <Button variant="outline" asChild><Link to={`${recordsPath(objectId)}/${recordId}/edit`}><Pencil className="mr-2 h-4 w-4" />Edit</Link></Button>}
            {canArchive && <Button variant="outline" className="text-rose-700" onClick={() => setArchiveOpen(true)}><Archive className="mr-2 h-4 w-4" />Archive</Button>}
          </div>
        </header>
        <div className="space-y-5">
          {layout.cards.filter((card) => !visibility.hiddenCards.has(card.id)).map((card) => {
            const elements = card.fields.filter((element) => !visibility.hiddenElements.has(element.id));
            if (!elements.length) return null;
            return <Card key={card.id} className="min-w-0">
              <CardHeader><CardTitle className="text-lg">{card.title}</CardTitle></CardHeader>
              <CardContent className={`grid gap-x-8 gap-y-6 ${card.columns === 1 ? "grid-cols-1" : card.columns === 3 ? "sm:grid-cols-2 xl:grid-cols-3" : "sm:grid-cols-2"}`}>
                {Array.from({ length: card.columns }).map((_, columnIndex) => (
                  <div key={columnIndex} className="min-w-0 space-y-6">
                    {elements.filter((element) => element.columnIndex === columnIndex).map((element) => {
                      if (element.type === "relationship") {
                        const panel = relationshipsQuery.panels.find((item) =>
                          String(item.definition.id) === String(element.definitionId) && item.side === element.side);
                        return panel ? <RelatedRecordsPanel key={element.id} objectId={objectId} recordId={recordId} object={object} record={record} definition={panel.definition} side={panel.side} showHeading={false} embedded displayMode={element.displayMode} /> : null;
                      }
                      const field = fields.find((item) => String(item.id) === String(element.fieldId));
                      if (!field) return null;
                      return <div key={element.id}>
                        <div className="mb-1 flex items-center gap-2"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{field.label}</p></div>
                        {field.field_type === "file" ? <CustomFieldFileDisplay value={fileDisplayValue(record.data?.[field.name])} /> : <p className="whitespace-pre-wrap break-words text-sm text-slate-900">{formatRecordValue(field, record.data?.[field.name], countriesByCode)}</p>}
                      </div>;
                    })}
                  </div>
                ))}
              </CardContent>
            </Card>;
          })}
        </div>
        {relationshipsQuery.isLoading ? <div className="mt-8 h-32 animate-pulse rounded-lg bg-slate-100" /> : relationshipsQuery.error ? (
          <Card className="mt-8 border-rose-200"><CardContent className="p-5 text-sm text-rose-700">Related records could not be loaded. {relationshipsQuery.error.message}</CardContent></Card>
        ) : unplacedRelationships.length > 0 && (
          <section className="mt-8 border-t pt-7">
            <h2 className="mb-4 text-lg font-semibold text-slate-950">Related records</h2>
            <div className="grid min-w-0 grid-cols-1 gap-4">
              {unplacedRelationships.map((panel) => <RelatedRecordsPanel key={`${panel.definition.id}-${panel.side}`} objectId={objectId} recordId={recordId} object={object} record={record} definition={panel.definition} side={panel.side} showHeading={false} fullWidth />)}
            </div>
          </section>
        )}
      </div>
      <Dialog open={archiveOpen} onOpenChange={setArchiveDialogOpen}>
        <DialogContent><DialogHeader><DialogTitle>Archive {record.display_value}?</DialogTitle><DialogDescription>This archives the {object.singular_label.toLowerCase()} record, not only one relationship link.</DialogDescription></DialogHeader><p className="text-sm text-slate-600">This archives this {object.object_key === "member_organisation_assignment" ? "assignment" : "record"} and all relationship links incident to this record. The record and relationship history are retained. Member and Organisation records and the primary organisation remain unchanged, as do relationships between other records.{object.object_key === "member_organisation_assignment" ? " Existing Department links remain unchanged." : ""}</p><ArchiveDependentsNotice details={archiveDependents} /><div><Label>Reason (optional)</Label><Textarea className="mt-2" value={reason} onChange={(event) => setReason(event.target.value)} /></div><DialogFooter><Button variant="outline" disabled={archive.isPending} onClick={() => setArchiveDialogOpen(false)}>Cancel</Button>{!archiveDependentsBlocked(archiveDependents) && <Button variant="destructive" disabled={archive.isPending} onClick={() => archive.mutate({ confirm: Boolean(archiveDependents) })}>{archive.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{archiveDependents ? (archiveDependents.total ? `Archive all (${archiveDependents.total + 1} records)` : "Archive record") : "Archive record"}</Button>}</DialogFooter></DialogContent>
      </Dialog>
    </Workspace>
  );
}

const permissionColumns = [
  ["can_view_records", "View"],
  ["can_create_records", "Create"],
  ["can_edit_records", "Edit"],
  ["can_archive_records", "Archive"],
  ["can_export_records", "Export (future)"],
];

export function CustomObjectPermissionsEditor({ objectId, canManage, archived = false }) {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const pageSize = 25;
  useEffect(() => setPage(1), [objectId]);
  const permissionsQuery = useQuery({
    queryKey: ["custom-objects", objectId, "permissions"],
    queryFn: async () => {
      const first = await request(`/api/custom-objects/${objectId}/permissions?page=1&pageSize=100`);
      const total = Number(first.total) || 0;
      const pageCount = Math.max(1, Math.ceil(total / 100));
      if (pageCount > 100)
        throw new Error("There are too many permission rows to load safely. Refine the role set before editing permissions.");
      const additional = [];
      for (let nextPage = 2; nextPage <= pageCount; nextPage += 1)
        additional.push(
          await request(`/api/custom-objects/${objectId}/permissions?page=${nextPage}&pageSize=100`),
        );
      return {
        ...first,
        data: [first, ...additional].flatMap((result) => result.data || []),
      };
    },
    retry: false,
  });
  const roles = Array.isArray(permissionsQuery.data?.roles)
    ? permissionsQuery.data.roles
    : [];
  const permissions = Array.isArray(permissionsQuery.data?.data)
    ? permissionsQuery.data.data
    : Array.isArray(permissionsQuery.data)
      ? permissionsQuery.data
      : [];
  const byRole = Object.fromEntries(permissions.map((permission) => [permission.role_id, permission]));
  const pages = Math.max(1, Math.ceil(roles.length / pageSize));
  const visibleRoles = roles.slice((page - 1) * pageSize, page * pageSize);
  useEffect(() => {
    if (!permissionsQuery.isFetching && page > pages) setPage(pages);
  }, [page, pages, permissionsQuery.isFetching]);
  const save = useMutation({
    mutationFn: ({ role, key, checked }) => {
      const current = byRole[role.id] || {};
      const next = applyRecordPermissionToggle(current, key, checked);
      return request(`/api/custom-objects/${objectId}/permissions`, {
        method: "PUT",
        body: JSON.stringify({
          role_id: role.id,
          ...next,
        }),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["custom-objects", objectId, "permissions"] });
      qc.invalidateQueries({ queryKey: ["directory-object-sources"] });
      qc.invalidateQueries({ queryKey: ["directory-object-source-values"] });
      toast.success("Record permissions updated");
    },
    onError: (error) => toast.error(error.message),
  });
  if (permissionsQuery.error?.status === 403)
    return <PageState title="Permission denied" message="You do not have access to this object's permission settings." />;
  if (permissionsQuery.isLoading)
    return <Card><CardContent className="grid h-40 place-items-center"><Loader2 className="h-6 w-6 animate-spin" /></CardContent></Card>;
  if (permissionsQuery.error)
    return <PageState title="Permissions could not be loaded" message={permissionsQuery.error.message} retry={permissionsQuery.refetch} />;
  return (
    <div className="space-y-5">
    <Card>
      <CardHeader><CardTitle className="text-lg">Record permissions by role</CardTitle><p className="text-sm text-slate-600">These capabilities control record work only. Manage Data Model remains a separate role feature.</p></CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full min-w-[680px] text-sm">
          <thead><tr className="border-b text-left text-xs uppercase text-slate-500"><th className="p-3">Role</th>{permissionColumns.map(([key, label]) => <th key={key} className="p-3 text-center">{label}</th>)}</tr></thead>
           <tbody>{visibleRoles.map((role) => {
            const permission = normalizeRecordPermissions(byRole[role.id]);
             return <tr key={role.id} className="border-b last:border-0"><td className="p-3 font-medium">{role.name}</td>{permissionColumns.map(([key]) => <td key={key} className="p-3 text-center"><Checkbox disabled={!canManage || archived || save.isPending} checked={permission[key]} onCheckedChange={(checked) => save.mutate({ role, key, checked: Boolean(checked) })} /></td>)}</tr>;
          })}</tbody>
        </table>
        {!roles.length && <p className="py-8 text-center text-sm text-slate-500">No roles are available.</p>}
        {!!roles.length && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-3 py-4 text-sm">
            <span className="text-slate-500">{roles.length} role{roles.length === 1 ? "" : "s"}</span>
            <div className="flex items-center gap-2">
              <Button size="icon" variant="outline" aria-label="Previous permissions page" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}><ChevronLeft className="h-4 w-4" /></Button>
              <span>Page {page} of {pages}</span>
              <Button size="icon" variant="outline" aria-label="Next permissions page" disabled={page >= pages} onClick={() => setPage((value) => value + 1)}><ChevronRight className="h-4 w-4" /></Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
    <CustomObjectFieldPermissionsEditor objectId={objectId} canManage={canManage} archived={archived} />
    </div>
  );
}

export function CustomObjectFieldPermissionsEditor({ objectId, canManage, archived = false }) {
  const qc = useQueryClient();
  const schema = useQuery({
    queryKey: ["custom-objects", objectId, "record-fields"],
    queryFn: () => loadCustomObjectFields(objectId, { request }),
    retry: false,
  });
  const permissions = useQuery({ queryKey: ["custom-objects", objectId, "field-permissions"], queryFn: () => request(`/api/custom-objects/${objectId}/field-permissions?pageSize=100`), retry: false });
  const rolesQuery = useQuery({ queryKey: ["custom-objects", objectId, "permissions", "roles"], queryFn: () => request(`/api/custom-objects/${objectId}/permissions?pageSize=100`), retry: false });
  const fields = readableFields(schema.data?.data || schema.data || []);
  const rows = permissions.data?.data || [];
  const roles = rolesQuery.data?.roles || [];
  const accessFor = (fieldId, roleId) => {
    const row = rows.find((item) => String(item.field_id) === String(fieldId) && String(item.role_id) === String(roleId));
    const access = row?.access || row?.access_level || row?.permission || "edit";
    return access === "edit" || access === "write" ? "write" : access;
  };
  const save = useMutation({
    mutationFn: ({ fieldId, roleId, access }) => request(`/api/custom-objects/${objectId}/field-permissions`, {
      method: "PUT", body: JSON.stringify({ field_id: fieldId, role_id: roleId, access_level: access === "write" ? "edit" : access }),
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["custom-objects", objectId, "field-permissions"] });
      qc.invalidateQueries({ queryKey: ["directory-object-sources"] });
      qc.invalidateQueries({ queryKey: ["directory-object-source-values"] });
      toast.success("Field permission updated");
    },
    onError: (error) => toast.error(error.message),
  });
  if (schema.isLoading || permissions.isLoading || rolesQuery.isLoading) return <Card><CardContent className="grid h-28 place-items-center"><Loader2 className="h-5 w-5 animate-spin" /></CardContent></Card>;
  if (schema.error || permissions.error || rolesQuery.error) return <Card className="border-rose-200"><CardContent className="py-5 text-sm text-rose-700">Field permissions could not be loaded. {(schema.error || permissions.error || rolesQuery.error).message}</CardContent></Card>;
  return <Card><CardHeader><CardTitle className="text-lg">Field access by role</CardTitle><p className="text-sm text-slate-600">No access hides a field; Read-only shows it without allowing changes; Edit allows changes. Fields without a rule retain legacy edit access.</p></CardHeader><CardContent className="overflow-x-auto">
    {!fields.length || !roles.length ? <p className="py-4 text-sm text-slate-500">Add active fields and roles to configure field access.</p> : <table className="w-full min-w-[700px] text-sm"><thead><tr className="border-b text-left text-xs uppercase text-slate-500"><th className="p-3">Field</th>{roles.map((role) => <th key={role.id} className="p-3">{role.name}</th>)}</tr></thead><tbody>{fields.map((field) => <tr key={field.id} className="border-b last:border-0"><td className="p-3 font-medium">{field.label}</td>{roles.map((role) => <td key={role.id} className="p-3"><Select disabled={!canManage || archived || save.isPending} value={accessFor(field.id, role.id)} onValueChange={(access) => save.mutate({ fieldId: field.id, roleId: role.id, access })}><SelectTrigger className="w-28"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">No access</SelectItem><SelectItem value="read">Read-only</SelectItem><SelectItem value="write">Edit</SelectItem></SelectContent></Select></td>)}</tr>)}</tbody></table>}
  </CardContent></Card>;
}
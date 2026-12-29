import { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { GripVertical, Loader2, ClipboardList, Plus, Pencil, Trash2, X, User, Building2, Filter, Upload, FileText, FileImage, FileSpreadsheet, File } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { createPageUrl } from "@/utils";
import { DragDropContext, Droppable, Draggable } from "@hello-pangea/dnd";
import { COUNTRIES } from "@/data/countries";
import {
  normalizePreferenceFieldOption,
  preparePreferenceFieldOptions
} from "@/lib/preferenceFieldOptions.mjs";

const FIELD_TYPES = [
  { value: 'text', label: 'Text' },
  { value: 'textarea', label: 'Multi-line Text' },
  { value: 'email', label: 'Email Address' },
  { value: 'url', label: 'URL / Website' },
  { value: 'date', label: 'Date' },
  { value: 'boolean', label: 'Yes/No (Boolean)' },
  { value: 'number', label: 'Number (Integer)' },
  { value: 'decimal', label: 'Decimal Number' },
  { value: 'picklist', label: 'Picklist (Multiple Selection)' },
  { value: 'dropdown', label: 'Dropdown (Single Selection)' },
  { value: 'country', label: 'Country (Single Selection)' },
  { value: 'countries', label: 'Countries (Multi-Select)' },
  { value: 'list', label: 'List (User-Defined Values)' },
  { value: 'file', label: 'File Upload' }
];

const ALLOWED_FILE_TYPES = [
  { value: 'pdf', label: 'PDF Documents', extension: '.pdf', icon: FileText },
  { value: 'word', label: 'Word Documents', extension: '.doc,.docx', icon: FileText },
  { value: 'excel', label: 'Excel Spreadsheets', extension: '.xls,.xlsx,.csv', icon: FileSpreadsheet },
  { value: 'powerpoint', label: 'PowerPoint Presentations', extension: '.ppt,.pptx', icon: FileText },
  { value: 'images', label: 'Images', extension: '.jpg,.jpeg,.png,.gif,.webp,.svg', icon: FileImage },
  { value: 'text', label: 'Text Files', extension: '.txt,.rtf', icon: FileText },
  { value: 'zip', label: 'Archives (ZIP, RAR)', extension: '.zip,.rar,.7z', icon: File },
  { value: 'video', label: 'Videos', extension: '.mp4,.mov,.avi,.webm', icon: File },
  { value: 'audio', label: 'Audio Files', extension: '.mp3,.wav,.m4a,.ogg', icon: File }
];

const ENTITY_SCOPES = [
  { value: 'member', label: 'Member', icon: User, description: 'Field appears in member preferences' },
  { value: 'organization', label: 'Organisation', icon: Building2, description: 'Field appears in organisation profile' }
];

/**
 * Normalize a preference-field option to {value, label}.
 * Stored options may be plain strings (e.g. from import scripts) or
 * {value, label} objects.  Both shapes are supported here so rendering
 * and editing work correctly regardless of what the DB contains.
 */
const resolveOption = normalizePreferenceFieldOption;

export default function CustomFieldsAdminPage() {
  const { isFeatureExcluded, isAccessReady } = useMemberAccess();
  const [accessChecked, setAccessChecked] = useState(false);
  const [activeTab, setActiveTab] = useState('member');
  const queryClient = useQueryClient();

  useEffect(() => {
    if (isAccessReady) {
      if (isFeatureExcluded('page_CustomFieldsAdmin')) {
        window.location.href = createPageUrl('Events');
      } else {
        setAccessChecked(true);
      }
    }
  }, [isFeatureExcluded, isAccessReady]);

  if (!accessChecked) {
    return (
      <div className="min-h-screen p-4 md:p-8 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  return (
    <div className="min-h-screen p-4 md:p-8">
      <div className="max-w-4xl mx-auto">
        <div className="flex items-center justify-between mb-8 max-lg:flex-wrap max-lg:gap-3">
          {/* Right padding on phones keeps the heading clear of the floating bookmark button. */}
          <div className="max-sm:pr-8">
            <h1 className="text-3xl md:text-4xl font-bold text-slate-900 mb-2 flex items-center gap-3">
              <ClipboardList className="w-8 h-8 text-blue-600" />
              Custom Fields
            </h1>
            <p className="text-slate-600">
              Define custom fields for members, organisations and organisation groups
            </p>
          </div>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          {/* Stacks until this area (not the screen, which the sidebar narrows) fits all three labels. */}
          <div className="[container-type:inline-size]">
            <TabsList className="grid h-auto w-full max-w-2xl grid-cols-1 gap-1 [@container_(min-width:37rem)]:grid-cols-[repeat(3,auto)] [@container_(min-width:37rem)]:justify-stretch [@container_(min-width:37rem)]:gap-0">
              <TabsTrigger value="member" className="min-h-9 gap-2 whitespace-normal [@container_(min-width:37rem)]:min-h-7" data-testid="tab-member-fields">
                <User className="w-4 h-4 shrink-0" />
                Member Fields
              </TabsTrigger>
              <TabsTrigger value="organization" className="min-h-9 gap-2 whitespace-normal [@container_(min-width:37rem)]:min-h-7" data-testid="tab-organization-fields">
                <Building2 className="w-4 h-4 shrink-0" />
                Organisation Fields
              </TabsTrigger>
              <TabsTrigger value="organization_group" className="min-h-9 gap-2 whitespace-normal [@container_(min-width:37rem)]:min-h-7" data-testid="tab-organization-group-fields">
                <Building2 className="w-4 h-4 shrink-0" />
                Organisation Group Fields
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="member">
            <CustomFieldsManager 
              queryClient={queryClient} 
              entityScope="member"
              title="Member Custom Fields"
              description="These fields appear in the 'Additional Info' section on each member's Preferences page"
            />
          </TabsContent>

          <TabsContent value="organization">
            <CustomFieldsManager 
              queryClient={queryClient} 
              entityScope="organization"
              title="Organisation Custom Fields"
              description="These fields appear when viewing an organisation's profile in the Organisation Directory"
            />
          </TabsContent>

          <TabsContent value="organization_group">
            <CustomFieldsManager 
              queryClient={queryClient} 
              entityScope="organization_group"
              title="Organisation Group Custom Fields"
              description="These fields appear on each organisation group's record in Organisation Groups"
            />
          </TabsContent>
        </Tabs>

        <Card className="mt-6 border-blue-200 bg-blue-50">
          <CardContent className="p-4">
            <div className="text-sm text-blue-800">
              <p className="font-medium mb-2">How Custom Fields Work:</p>
              <ul className="list-disc pl-5 space-y-1">
                <li><strong>Member Fields:</strong> Members can edit these in their Preferences page under "Additional Info"</li>
                <li><strong>Organisation Fields:</strong> Organisation admins can edit these, and values are displayed when clicking an organisation in the directory</li>
                <li><strong>Organisation Group Fields:</strong> Only administrators can edit these directly, on each group's record in Organisation Groups, where the values are displayed. They can also be shown as a column or filter in the Groups list, and forms set up to create or update groups can fill them in</li>
              </ul>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

// Visibility location options for organization fields
const VISIBILITY_LOCATIONS = [
  { key: 'show_in_my_organisation', label: 'My Organisation', description: 'Member\'s own organisation page' },
  { key: 'show_in_directory_card', label: 'Directory Card', description: 'Organisation directory flip card' },
  { key: 'show_in_admin_column', label: 'Show as column in CRM list', description: 'Available as a column in the Admin organisations CRM table' },
  { key: 'show_in_admin_filter', label: 'Show as filter in CRM list', description: 'Appears in the filter sidebar on the Admin organisations CRM page' }
];

// Visibility location options for member fields
const MEMBER_VISIBILITY_LOCATIONS = [
  { key: 'show_in_my_preferences', label: 'My Preferences', description: 'Member\'s own preferences page' },
  { key: 'show_in_member_directory', label: 'Member Directory', description: 'Member directory listing' },
  { key: 'show_in_member_admin_column', label: 'Show as column in CRM list', description: 'Available as a column in the Admin members CRM table' },
  { key: 'show_in_member_admin_filter', label: 'Show as filter in CRM list', description: 'Appears in the filter sidebar on the Admin members CRM page' }
];

// Helpers: derive the new column/filter flags with backward-compatible
// fallback to the legacy show_in_admin_list / show_in_member_admin_list
// flags. A field where the legacy flag is true (or unset) is treated as
// both column-visible and filter-visible until an admin explicitly
// changes either toggle.
export function isOrgAdminColumnVisible(field) {
  if (!field) return false;
  if (field.show_in_admin_column === false) return false;
  if (field.show_in_admin_column === true) return true;
  return field.show_in_admin_list !== false;
}
export function isOrgAdminFilterVisible(field) {
  if (!field) return false;
  if (field.show_in_admin_filter === false) return false;
  if (field.show_in_admin_filter === true) return true;
  return field.show_in_admin_list !== false;
}
export function isMemberAdminColumnVisible(field) {
  if (!field) return false;
  if (field.show_in_member_admin_column === false) return false;
  if (field.show_in_member_admin_column === true) return true;
  return field.show_in_member_admin_list !== false;
}
export function isMemberAdminFilterVisible(field) {
  if (!field) return false;
  if (field.show_in_member_admin_filter === false) return false;
  if (field.show_in_member_admin_filter === true) return true;
  return field.show_in_member_admin_list !== false;
}

function parseDirectoryConfig(field) {
  if (!field?.directory_visibility) return null;
  let vis = field.directory_visibility;
  if (typeof vis === 'string') {
    try { vis = JSON.parse(vis); } catch { return null; }
  }
  if (Array.isArray(vis)) return { ids: vis, labels: {}, display: {} };
  if (vis && typeof vis === 'object') {
    return {
      ids: Array.isArray(vis.ids) ? vis.ids : [],
      labels: (vis.labels && typeof vis.labels === 'object' && !Array.isArray(vis.labels)) ? vis.labels : {},
      display: (vis.display && typeof vis.display === 'object' && !Array.isArray(vis.display)) ? vis.display : {}
    };
  }
  return null;
}

function parseDirectoryDisplayConfig(field) {
  const parsed = parseDirectoryConfig(field);
  const raw = parsed?.display || {};
  const out = {};
  for (const [dirId, entry] of Object.entries(raw)) {
    if (!entry || typeof entry !== 'object') continue;
    out[dirId] = {
      front: entry.front !== false,
      back: entry.back !== false,
      order: (typeof entry.order === 'number' && Number.isFinite(entry.order)) ? String(entry.order) : ''
    };
  }
  return out;
}

function parseDirectoryVisibility(field, scope) {
  const parsed = parseDirectoryConfig(field);
  if (parsed) return parsed.ids;
  if (scope === 'organization' && field.show_in_directory_card !== false) return ['main'];
  if (scope === 'member' && field.show_in_member_directory !== false) return ['main'];
  return [];
}

function parseDirectoryLabelOverrides(field) {
  const parsed = parseDirectoryConfig(field);
  return parsed?.labels || {};
}

function CustomFieldsManager({ queryClient, entityScope, title, description }) {
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingField, setEditingField] = useState(null);
  const [fieldName, setFieldName] = useState('');
  const [fieldLabel, setFieldLabel] = useState('');
  const [fieldType, setFieldType] = useState('text');
  const [fieldRequired, setFieldRequired] = useState(false);
  const [fieldOptions, setFieldOptions] = useState([]);
  const [newOptionValue, setNewOptionValue] = useState('');
  const [newOptionLabel, setNewOptionLabel] = useState('');
  const [fieldFilterable, setFieldFilterable] = useState(false);
  const [fieldFilterMultiSelect, setFieldFilterMultiSelect] = useState(false);
  const [minSelections, setMinSelections] = useState('');
  const [maxSelections, setMaxSelections] = useState('');
  const [minLength, setMinLength] = useState('');
  const [maxLength, setMaxLength] = useState('');
  const [allowedFileTypes, setAllowedFileTypes] = useState([]);
  const [publicAccess, setPublicAccess] = useState(false);
  // Country field configuration
  const [allCountries, setAllCountries] = useState(true);
  const [selectedCountries, setSelectedCountries] = useState([]);
  const [defaultCountry, setDefaultCountry] = useState('');
  const [defaultCountries, setDefaultCountries] = useState([]);
  // Visibility toggles for organization fields
  const [showInMyOrganisation, setShowInMyOrganisation] = useState(true);
  const [showInAdminColumn, setShowInAdminColumn] = useState(true);
  const [showInAdminFilter, setShowInAdminFilter] = useState(true);
  // Visibility toggles for member fields
  const [showInMyPreferences, setShowInMyPreferences] = useState(true);
  const [showInMemberAdminColumn, setShowInMemberAdminColumn] = useState(true);
  const [showInMemberAdminFilter, setShowInMemberAdminFilter] = useState(true);
  // Per-directory visibility (replaces single directory toggle)
  const [directoryVisibility, setDirectoryVisibility] = useState(['main']);
  // Per-directory display label overrides (keyed by directory id, 'main' for the built-in directory)
  const [directoryLabelOverrides, setDirectoryLabelOverrides] = useState({});
  // Per-directory front/back/order display config (keyed by directory id)
  const [directoryDisplayConfig, setDirectoryDisplayConfig] = useState({});

  const { data: preferenceFields = [], isLoading } = useQuery({
    queryKey: ['/api/entities/PreferenceField', entityScope],
    queryFn: async () => {
      try {
        const fields = await base44.entities.PreferenceField.list({
          filter: { entity_scope: entityScope },
          sort: { display_order: 'asc' }
        });
        return fields || [];
      } catch (error) {
        console.warn('entity_scope filter failed, falling back to client-side filter:', error);
        try {
          const allFields = await base44.entities.PreferenceField.list({
            sort: { display_order: 'asc' }
          });
          return (allFields || []).filter(f => 
            entityScope === 'member' 
              ? (!f.entity_scope || f.entity_scope === 'member')
              : f.entity_scope === entityScope
          );
        } catch (fallbackError) {
          console.error('Failed to fetch preference fields:', fallbackError);
          return [];
        }
      }
    }
  });

  const { data: dynamicDirectories = [] } = useQuery({
    queryKey: ['/api/entities/DynamicDirectory', entityScope],
    queryFn: async () => {
      try {
        const dirs = await base44.entities.DynamicDirectory.list({
          filter: { is_active: true, entity_type: entityScope },
          sort: { name: 'asc' }
        });
        return dirs || [];
      } catch {
        try {
          const allDirs = await base44.entities.DynamicDirectory.list({
            filter: { is_active: true },
            sort: { name: 'asc' }
          });
          return (allDirs || []).filter(d => d.entity_type === entityScope);
        } catch {
          return [];
        }
      }
    }
  });

  const createFieldMutation = useMutation({
    mutationFn: async (fieldData) => {
      return await base44.entities.PreferenceField.create(fieldData);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/entities/PreferenceField', entityScope] });
      toast.success('Custom field created successfully');
      resetForm();
    },
    onError: (error) => {
      toast.error('Failed to create field: ' + error.message);
    }
  });

  const updateFieldMutation = useMutation({
    mutationFn: async ({ id, data }) => {
      return await base44.entities.PreferenceField.update(id, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/entities/PreferenceField', entityScope] });
      toast.success('Custom field updated successfully');
      resetForm();
    },
    onError: (error) => {
      toast.error('Failed to update field: ' + error.message);
    }
  });

  const deleteFieldMutation = useMutation({
    mutationFn: async (id) => {
      return await base44.entities.PreferenceField.delete(id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/entities/PreferenceField', entityScope] });
      toast.success('Custom field deleted successfully');
    },
    onError: (error) => {
      toast.error('Failed to delete field: ' + error.message);
    }
  });

  const handleDragEnd = async (result) => {
    if (!result.destination) return;

    const items = Array.from(preferenceFields);
    const [reorderedItem] = items.splice(result.source.index, 1);
    items.splice(result.destination.index, 0, reorderedItem);

    // Update display_order for all affected items
    for (let i = 0; i < items.length; i++) {
      if (items[i].display_order !== i) {
        try {
          await base44.entities.PreferenceField.update(items[i].id, { display_order: i });
        } catch (error) {
          console.error('Failed to update display order:', error);
        }
      }
    }
    
    queryClient.invalidateQueries({ queryKey: ['/api/entities/PreferenceField', entityScope] });
  };

  const resetForm = () => {
    setIsDialogOpen(false);
    setEditingField(null);
    setFieldName('');
    setFieldLabel('');
    setFieldType('text');
    setFieldRequired(false);
    setFieldOptions([]);
    setNewOptionValue('');
    setNewOptionLabel('');
    setFieldFilterable(false);
    setFieldFilterMultiSelect(false);
    setMinSelections('');
    setMaxSelections('');
    setMinLength('');
    setMaxLength('');
    setAllowedFileTypes([]);
    setPublicAccess(false);
    // Reset country configuration
    setAllCountries(true);
    setSelectedCountries([]);
    setDefaultCountry('');
    setDefaultCountries([]);
    setShowInMyOrganisation(true);
    setShowInAdminColumn(true);
    setShowInAdminFilter(true);
    setShowInMyPreferences(true);
    setShowInMemberAdminColumn(true);
    setShowInMemberAdminFilter(true);
    setDirectoryVisibility(['main']);
    setDirectoryLabelOverrides({});
    setDirectoryDisplayConfig({});
  };

  const handleOpenCreateDialog = () => {
    resetForm();
    setIsDialogOpen(true);
  };

  const handleOpenEditDialog = (field) => {
    setEditingField(field);
    setFieldName(field.name || '');
    setFieldLabel(field.label || '');
    setFieldType(field.field_type || 'text');
    setFieldRequired(field.is_required || false);
    setFieldOptions((field.options || []).map(resolveOption));
    setFieldFilterable(field.is_filterable || false);
    setFieldFilterMultiSelect(field.filter_multi_select === true);
    setMinSelections(field.min_selections != null ? String(field.min_selections) : '');
    setMaxSelections(field.max_selections != null ? String(field.max_selections) : '');
    setMinLength(field.min_length != null ? String(field.min_length) : '');
    setMaxLength(field.max_length != null ? String(field.max_length) : '');
    // Parse allowed_file_types - handle both array and JSON string formats
    let parsedFileTypes = [];
    if (field.allowed_file_types) {
      if (Array.isArray(field.allowed_file_types)) {
        parsedFileTypes = field.allowed_file_types;
      } else if (typeof field.allowed_file_types === 'string') {
        try {
          parsedFileTypes = JSON.parse(field.allowed_file_types);
          if (!Array.isArray(parsedFileTypes)) parsedFileTypes = [];
        } catch {
          parsedFileTypes = [];
        }
      }
    }
    setAllowedFileTypes(parsedFileTypes);
    setPublicAccess(field.public_access === true);
    // Load country field configuration (normalize JSON strings to arrays)
    setAllCountries(field.all_countries !== false);
    let parsedSelectedCountries = field.selected_countries || [];
    if (typeof parsedSelectedCountries === 'string') {
      try { parsedSelectedCountries = JSON.parse(parsedSelectedCountries); } catch { parsedSelectedCountries = []; }
    }
    setSelectedCountries(Array.isArray(parsedSelectedCountries) ? parsedSelectedCountries : []);
    setDefaultCountry(field.default_country || '');
    let parsedDefaultCountries = field.default_countries || [];
    if (typeof parsedDefaultCountries === 'string') {
      try { parsedDefaultCountries = JSON.parse(parsedDefaultCountries); } catch { parsedDefaultCountries = []; }
    }
    setDefaultCountries(Array.isArray(parsedDefaultCountries) ? parsedDefaultCountries : []);
    setShowInMyOrganisation(field.show_in_my_organisation !== false);
    setShowInAdminColumn(isOrgAdminColumnVisible(field));
    setShowInAdminFilter(isOrgAdminFilterVisible(field));
    setShowInMyPreferences(field.show_in_my_preferences !== false);
    setShowInMemberAdminColumn(isMemberAdminColumnVisible(field));
    setShowInMemberAdminFilter(isMemberAdminFilterVisible(field));
    setDirectoryVisibility(parseDirectoryVisibility(field, entityScope));
    setDirectoryLabelOverrides(parseDirectoryLabelOverrides(field));
    setDirectoryDisplayConfig(parseDirectoryDisplayConfig(field));
    setIsDialogOpen(true);
  };

  const handleAddOption = () => {
    if (!newOptionValue.trim()) return;
    const value = newOptionValue.trim();
    if (fieldOptions.some(option => resolveOption(option).value === value)) {
      toast.error('Stored option values must be unique');
      return;
    }
    const option = {
      value,
      label: newOptionLabel.trim() || value
    };
    setFieldOptions([...fieldOptions, option]);
    setNewOptionValue('');
    setNewOptionLabel('');
  };

  const handleRemoveOption = (index) => {
    setFieldOptions(fieldOptions.filter((_, i) => i !== index));
  };

  const handleOptionDragEnd = (result) => {
    if (!result.destination) return;
    const items = Array.from(fieldOptions);
    const [reorderedItem] = items.splice(result.source.index, 1);
    items.splice(result.destination.index, 0, reorderedItem);
    setFieldOptions(items);
  };

  const handleSubmit = () => {
    if (!fieldName.trim() || !fieldLabel.trim()) {
      toast.error('Please provide both field name and label');
      return;
    }

    // Validate file field has at least one allowed file type
    if (fieldType === 'file' && allowedFileTypes.length === 0) {
      toast.error('Please select at least one allowed file type');
      return;
    }

    // Validate country fields have at least one country selected when not using all
    if ((fieldType === 'country' || fieldType === 'countries') && !allCountries && selectedCountries.length === 0) {
      toast.error('Please select at least one country or enable "Include all countries"');
      return;
    }

    let normalizedOptions = null;
    if (fieldType === 'picklist' || fieldType === 'dropdown') {
      const prepared = preparePreferenceFieldOptions(fieldOptions);
      if (prepared.error) {
        toast.error(prepared.error);
        return;
      }
      normalizedOptions = prepared.options;
    }

    // Note: We no longer require options for picklist/dropdown fields
    // This allows creating fields where options are added per-record (e.g., approved domains per organisation)

    // Filter defaults to only include valid selected countries
    const validDefaultCountry = fieldType === 'country' && defaultCountry 
      ? (allCountries || selectedCountries.includes(defaultCountry) ? defaultCountry : '') 
      : null;
    const validDefaultCountries = fieldType === 'countries' && defaultCountries.length > 0
      ? (allCountries ? defaultCountries : defaultCountries.filter(c => selectedCountries.includes(c)))
      : null;

    const fieldData = {
      name: fieldName.trim().toLowerCase().replace(/\s+/g, '_'),
      label: fieldLabel.trim(),
      field_type: fieldType,
      is_required: fieldRequired,
      options: normalizedOptions,
      display_order: editingField ? editingField.display_order : preferenceFields.length,
      is_active: true,
      entity_scope: entityScope,
      is_filterable: (fieldType === 'picklist' || fieldType === 'dropdown' || fieldType === 'country' || fieldType === 'countries' || fieldType === 'boolean') ? fieldFilterable : false,
      filter_multi_select: (
        (fieldType === 'picklist' || fieldType === 'dropdown' || fieldType === 'country' || fieldType === 'countries')
        && fieldFilterable
      ) ? fieldFilterMultiSelect : false,
      min_selections: fieldType === 'picklist' && minSelections ? parseInt(minSelections, 10) : null,
      max_selections: fieldType === 'picklist' && maxSelections ? parseInt(maxSelections, 10) : null,
      min_length: fieldType === 'textarea' && minLength ? parseInt(minLength, 10) : null,
      max_length: fieldType === 'textarea' && maxLength ? parseInt(maxLength, 10) : null,
      allowed_file_types: fieldType === 'file' ? allowedFileTypes : null,
      public_access: fieldType === 'file' ? publicAccess : null,
      // Country field configuration
      all_countries: (fieldType === 'country' || fieldType === 'countries') ? allCountries : null,
      selected_countries: (fieldType === 'country' || fieldType === 'countries') && !allCountries ? selectedCountries : null,
      default_country: validDefaultCountry,
      default_countries: validDefaultCountries,
      show_in_my_organisation: entityScope === 'organization' ? showInMyOrganisation : true,
      show_in_directory_card: entityScope === 'organization' ? directoryVisibility.includes('main') : true,
      show_in_admin_column: (entityScope === 'organization' || entityScope === 'organization_group') ? showInAdminColumn : true,
      show_in_admin_filter: (entityScope === 'organization' || entityScope === 'organization_group') ? showInAdminFilter : true,
      // Mirror the legacy admin-list flag so any other readers keep working.
      show_in_admin_list: (entityScope === 'organization' || entityScope === 'organization_group') ? (showInAdminColumn || showInAdminFilter) : true,
      show_in_my_preferences: entityScope === 'member' ? showInMyPreferences : true,
      show_in_member_directory: entityScope === 'member' ? directoryVisibility.includes('main') : true,
      show_in_member_admin_column: entityScope === 'member' ? showInMemberAdminColumn : true,
      show_in_member_admin_filter: entityScope === 'member' ? showInMemberAdminFilter : true,
      show_in_member_admin_list: entityScope === 'member' ? (showInMemberAdminColumn || showInMemberAdminFilter) : true,
      directory_visibility: JSON.stringify({
        ids: directoryVisibility,
        labels: Object.fromEntries(
          Object.entries(directoryLabelOverrides)
            .filter(([dirId, val]) =>
              directoryVisibility.includes(dirId) &&
              typeof val === 'string' &&
              val.trim().length > 0
            )
            .map(([dirId, val]) => [dirId, val.trim()])
        ),
        display: Object.fromEntries(
          directoryVisibility.map((dirId) => {
            const entry = directoryDisplayConfig[dirId] || {};
            const orderNum = entry.order !== '' && entry.order != null ? parseInt(entry.order, 10) : NaN;
            const out = {
              front: entityScope === 'organization' ? false : entry.front !== false,
              back: entry.back !== false
            };
            if (Number.isFinite(orderNum)) out.order = orderNum;
            return [dirId, out];
          })
        )
      })
    };

    if (editingField) {
      updateFieldMutation.mutate({ id: editingField.id, data: fieldData });
    } else {
      createFieldMutation.mutate(fieldData);
    }
  };

  const handleToggleActive = (field) => {
    updateFieldMutation.mutate({
      id: field.id,
      data: { is_active: !field.is_active }
    });
  };

  const ScopeIcon = entityScope === 'member' ? User : Building2;

  const setDisplayEntry = (dirId, patch) => {
    setDirectoryDisplayConfig(prev => ({
      ...prev,
      [dirId]: { front: true, back: true, order: '', ...(prev[dirId] || {}), ...patch }
    }));
  };

  const renderDirectoryRow = (dirId, dirName, testSuffix) => {
    const checked = directoryVisibility.includes(dirId);
    const entry = directoryDisplayConfig[dirId] || { front: true, back: true, order: '' };
    return (
      <div key={dirId} className={`rounded-lg border p-3 space-y-2 ${checked ? 'border-blue-200 bg-white' : 'border-slate-200 bg-slate-50'}`}>
        <div className="flex items-center gap-2">
          <Checkbox
            id={`dir-vis-${testSuffix}`}
            checked={checked}
            onCheckedChange={(isChecked) => {
              if (isChecked) {
                setDirectoryVisibility(prev => [...prev, dirId]);
              } else {
                setDirectoryVisibility(prev => prev.filter(id => id !== dirId));
                setDirectoryLabelOverrides(prev => {
                  const next = { ...prev };
                  delete next[dirId];
                  return next;
                });
                setDirectoryDisplayConfig(prev => {
                  const next = { ...prev };
                  delete next[dirId];
                  return next;
                });
              }
            }}
            data-testid={`checkbox-dir-vis-${testSuffix}`}
          />
          <Label htmlFor={`dir-vis-${testSuffix}`} className="cursor-pointer text-sm font-medium flex-1 min-w-0">
            {dirName}
          </Label>
        </div>
        {checked && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pl-6">
            <Input
              type="text"
              placeholder="Display label override (optional)"
              value={directoryLabelOverrides[dirId] || ''}
              onChange={(e) => setDirectoryLabelOverrides(prev => ({ ...prev, [dirId]: e.target.value }))}
              className="h-8 w-56 text-sm"
              data-testid={`input-dir-label-${testSuffix}`}
            />
            {entityScope === 'member' && (
              <div className="flex items-center gap-2">
                <Switch
                  id={`dir-front-${testSuffix}`}
                  checked={entry.front !== false}
                  onCheckedChange={(v) => setDisplayEntry(dirId, { front: v })}
                  data-testid={`switch-dir-front-${testSuffix}`}
                />
                <Label htmlFor={`dir-front-${testSuffix}`} className="cursor-pointer text-xs text-slate-600">Card front</Label>
              </div>
            )}
            <div className="flex items-center gap-2">
              <Switch
                id={`dir-back-${testSuffix}`}
                checked={entry.back !== false}
                onCheckedChange={(v) => setDisplayEntry(dirId, { back: v })}
                data-testid={`switch-dir-back-${testSuffix}`}
              />
              <Label htmlFor={`dir-back-${testSuffix}`} className="cursor-pointer text-xs text-slate-600">
                {entityScope === 'member' ? 'Card back (profile)' : 'Detail popup'}
              </Label>
            </div>
            <div className="flex items-center gap-2">
              <Label htmlFor={`dir-order-${testSuffix}`} className="text-xs text-slate-600">Order</Label>
              <Input
                id={`dir-order-${testSuffix}`}
                type="number"
                min="0"
                placeholder="—"
                value={entry.order ?? ''}
                onChange={(e) => setDisplayEntry(dirId, { order: e.target.value })}
                className="h-8 w-20 text-sm"
                data-testid={`input-dir-order-${testSuffix}`}
              />
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between max-sm:flex-col max-sm:items-start max-sm:gap-4">
          <div>
            <CardTitle className="flex items-center gap-2 max-sm:mb-2 max-sm:leading-tight">
              <ScopeIcon className="w-5 h-5 shrink-0 text-blue-600" />
              {title}
            </CardTitle>
            <CardDescription>{description}</CardDescription>
          </div>
          <Button 
            onClick={handleOpenCreateDialog}
            className="gap-2 bg-blue-600 hover:bg-blue-700"
            data-testid={`button-add-${entityScope}-field`}
          >
            <Plus className="w-4 h-4" />
            Add Field
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
          </div>
        ) : preferenceFields.length === 0 ? (
          <div className="text-center py-8 text-slate-500 border border-dashed border-slate-200 rounded-lg">
            <ScopeIcon className="w-12 h-12 mx-auto mb-3 text-slate-300" />
            <p>No {entityScope === 'member' ? 'member' : 'organisation'} custom fields defined yet.</p>
            <p className="text-sm mt-1">Click "Add Field" to create your first custom field.</p>
          </div>
        ) : (
          <DragDropContext onDragEnd={handleDragEnd}>
            <Droppable droppableId={`${entityScope}-fields`}>
              {(provided) => (
                <div
                  {...provided.droppableProps}
                  ref={provided.innerRef}
                  className="space-y-3"
                >
                  {preferenceFields.map((field, index) => (
                    <Draggable key={field.id} draggableId={field.id} index={index}>
                      {(provided, snapshot) => (
                        <div
                          ref={provided.innerRef}
                          {...provided.draggableProps}
                          className={`flex items-center gap-3 p-4 border rounded-lg transition-all ${
                            snapshot.isDragging ? 'shadow-lg border-blue-300' : ''
                          } ${field.is_active ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-200 opacity-60'}`}
                          data-testid={`field-item-${field.id}`}
                        >
                          <div
                            {...provided.dragHandleProps}
                            className="cursor-grab active:cursor-grabbing p-1 hover:bg-slate-100 rounded"
                          >
                            <GripVertical className="w-4 h-4 text-slate-400" />
                          </div>
                          
                          <div className="flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-medium text-slate-900">{field.label}</span>
                              <span className="text-xs bg-slate-100 text-slate-600 px-2 py-0.5 rounded">
                                {FIELD_TYPES.find(t => t.value === field.field_type)?.label || field.field_type}
                              </span>
                              {field.is_required && (
                                <span className="text-xs bg-warning/10 text-warning px-2 py-0.5 rounded">Required</span>
                              )}
                              {field.is_filterable && (
                                <span className="text-xs bg-purple-100 text-purple-700 px-2 py-0.5 rounded flex items-center gap-1">
                                  <Filter className="w-3 h-3" />
                                  Filterable
                                </span>
                              )}
                              {!field.is_active && (
                                <span className="text-xs bg-red-100 text-red-700 px-2 py-0.5 rounded">Inactive</span>
                              )}
                            </div>
                            <p className="text-sm text-slate-500 mt-1">Field name: {field.name}</p>
                            {entityScope === 'organization_group' && (() => {
                              const adminCol = isOrgAdminColumnVisible(field);
                              const adminFilter = isOrgAdminFilterVisible(field);
                              const hasAny = adminCol || adminFilter;
                              return (
                                <div className="flex items-center gap-2 mt-1 flex-wrap">
                                  <span className="text-xs text-slate-400">Visible in:</span>
                                  {adminCol && (
                                    <span className="text-xs bg-warning/10 text-warning px-1.5 py-0.5 rounded">Groups list column</span>
                                  )}
                                  {adminFilter && (
                                    <span className="text-xs bg-warning/10 text-warning px-1.5 py-0.5 rounded">Groups list filter</span>
                                  )}
                                  {!hasAny && (
                                    <span className="text-xs text-slate-400 italic">None</span>
                                  )}
                                </div>
                              );
                            })()}
                            {entityScope === 'organization' && (() => {
                              const dirVis = parseDirectoryVisibility(field, 'organization');
                              const dirLabels = parseDirectoryLabelOverrides(field);
                              const adminCol = isOrgAdminColumnVisible(field);
                              const adminFilter = isOrgAdminFilterVisible(field);
                              const hasAnyVisibility = field.show_in_my_organisation !== false || dirVis.length > 0 || adminCol || adminFilter;
                              return (
                                <div className="flex items-center gap-2 mt-1 flex-wrap">
                                  <span className="text-xs text-slate-400">Visible in:</span>
                                  {field.show_in_my_organisation !== false && (
                                    <span className="text-xs bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded">My Org</span>
                                  )}
                                  {dirVis.includes('main') && (
                                    <span className="text-xs bg-green-50 text-green-600 px-1.5 py-0.5 rounded">
                                      Main Directory{dirLabels.main ? ` → "${dirLabels.main}"` : ''}
                                    </span>
                                  )}
                                  {dirVis.filter(id => id !== 'main').map(dirId => {
                                    const dir = dynamicDirectories.find(d => d.id === dirId);
                                    const override = dirLabels[dirId];
                                    return (
                                      <span key={dirId} className="text-xs bg-teal-50 text-teal-600 px-1.5 py-0.5 rounded">
                                        {dir?.name || dirId}{override ? ` → "${override}"` : ''}
                                      </span>
                                    );
                                  })}
                                  {adminCol && (
                                    <span className="text-xs bg-warning/10 text-warning px-1.5 py-0.5 rounded">Admin column</span>
                                  )}
                                  {adminFilter && (
                                    <span className="text-xs bg-warning/10 text-warning px-1.5 py-0.5 rounded">Admin filter</span>
                                  )}
                                  {!hasAnyVisibility && (
                                    <span className="text-xs text-slate-400 italic">None</span>
                                  )}
                                </div>
                              );
                            })()}
                            {entityScope === 'member' && (() => {
                              const dirVis = parseDirectoryVisibility(field, 'member');
                              const dirLabels = parseDirectoryLabelOverrides(field);
                              const adminCol = isMemberAdminColumnVisible(field);
                              const adminFilter = isMemberAdminFilterVisible(field);
                              const hasAnyVisibility = field.show_in_my_preferences !== false || dirVis.length > 0 || adminCol || adminFilter;
                              return (
                                <div className="flex items-center gap-2 mt-1 flex-wrap">
                                  <span className="text-xs text-slate-400">Visible in:</span>
                                  {field.show_in_my_preferences !== false && (
                                    <span className="text-xs bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded">My Prefs</span>
                                  )}
                                  {dirVis.includes('main') && (
                                    <span className="text-xs bg-green-50 text-green-600 px-1.5 py-0.5 rounded">
                                      Main Directory{dirLabels.main ? ` → "${dirLabels.main}"` : ''}
                                    </span>
                                  )}
                                  {dirVis.filter(id => id !== 'main').map(dirId => {
                                    const dir = dynamicDirectories.find(d => d.id === dirId);
                                    const override = dirLabels[dirId];
                                    return (
                                      <span key={dirId} className="text-xs bg-teal-50 text-teal-600 px-1.5 py-0.5 rounded">
                                        {dir?.name || dirId}{override ? ` → "${override}"` : ''}
                                      </span>
                                    );
                                  })}
                                  {adminCol && (
                                    <span className="text-xs bg-warning/10 text-warning px-1.5 py-0.5 rounded">Admin column</span>
                                  )}
                                  {adminFilter && (
                                    <span className="text-xs bg-warning/10 text-warning px-1.5 py-0.5 rounded">Admin filter</span>
                                  )}
                                  {!hasAnyVisibility && (
                                    <span className="text-xs text-slate-400 italic">None</span>
                                  )}
                                </div>
                              );
                            })()}
                            {field.options && field.options.length > 0 && (
                              <p className="text-sm text-slate-400 mt-1">
                                Options: {field.options.map(o => resolveOption(o).label).join(', ')}
                              </p>
                            )}
                            {field.field_type === 'file' && field.allowed_file_types && (() => {
                              let types = field.allowed_file_types;
                              if (typeof types === 'string') {
                                try { types = JSON.parse(types); } catch { types = []; }
                              }
                              if (!Array.isArray(types) || types.length === 0) return null;
                              return (
                                <p className="text-sm text-slate-400 mt-1">
                                  Allowed: {types.map(t => ALLOWED_FILE_TYPES.find(ft => ft.value === t)?.label).filter(Boolean).join(', ')}
                                </p>
                              );
                            })()}
                          </div>
                          
                          <div className="flex items-center gap-2">
                            <Switch
                              checked={field.is_active}
                              onCheckedChange={() => handleToggleActive(field)}
                              data-testid={`switch-field-active-${field.id}`}
                            />
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleOpenEditDialog(field)}
                              data-testid={`button-edit-field-${field.id}`}
                            >
                              <Pencil className="w-4 h-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => {
                                if (confirm('Are you sure you want to delete this field? All saved values for this field will also be deleted.')) {
                                  deleteFieldMutation.mutate(field.id);
                                }
                              }}
                              className="text-red-600 hover:text-red-700 hover:bg-red-50"
                              data-testid={`button-delete-field-${field.id}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </div>
                        </div>
                      )}
                    </Draggable>
                  ))}
                  {provided.placeholder}
                </div>
              )}
            </Droppable>
          </DragDropContext>
        )}
      </CardContent>

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="sm:max-w-[760px] max-h-[90vh] flex flex-col">
          <DialogHeader className="flex-shrink-0">
            <DialogTitle>
              {editingField ? 'Edit Custom Field' : 'Create Custom Field'}
            </DialogTitle>
            <DialogDescription>
              {editingField 
                ? 'Update the settings for this custom field.'
                : `Add a new custom field for ${entityScope === 'member' ? 'members' : 'organisations'}.`}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4 overflow-y-auto flex-1">
            <div className="space-y-2">
              <Label htmlFor="fieldLabel">Field Label *</Label>
              <Input
                id="fieldLabel"
                value={fieldLabel}
                onChange={(e) => setFieldLabel(e.target.value)}
                placeholder="e.g., Department, Industry"
                data-testid="input-field-label"
              />
              <p className="text-xs text-slate-500">This is what users will see</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="fieldName">Field Name *</Label>
              <Input
                id="fieldName"
                value={fieldName}
                onChange={(e) => setFieldName(e.target.value)}
                placeholder="e.g., department, industry"
                data-testid="input-field-name"
              />
              <p className="text-xs text-slate-500">Internal identifier (lowercase, no spaces)</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="fieldType">Field Type *</Label>
              <Select value={fieldType} onValueChange={setFieldType}>
                <SelectTrigger data-testid="select-field-type">
                  <SelectValue placeholder="Select field type" />
                </SelectTrigger>
                <SelectContent>
                  {FIELD_TYPES.map((type) => (
                    <SelectItem key={type.value} value={type.value}>
                      {type.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {fieldType === 'list' && (
              <div className="p-3 bg-green-50 rounded-lg border border-green-200">
                <p className="text-sm text-green-800">
                  <strong>List Field:</strong> Users can add their own custom values to this field. 
                  Unlike picklists, there are no pre-defined options - each {entityScope === 'member' ? 'member' : 'organisation'} can enter their own list items.
                </p>
                <p className="text-xs text-green-600 mt-1">
                  Example uses: skills, interests, tags, domains, certifications
                </p>
              </div>
            )}

            {fieldType === 'file' && (
              <div className="space-y-3">
                <div className="p-3 bg-blue-50 rounded-lg border border-blue-200">
                  <p className="text-sm text-blue-800">
                    <strong>File Upload Field:</strong> Users can upload files. 
                    Files are stored {publicAccess ? 'publicly (accessible without authentication)' : 'privately (requires authentication to access)'}.
                  </p>
                </div>
                
                <div className="flex items-center justify-between p-3 border rounded-lg">
                  <div>
                    <Label className="text-sm font-medium">Public Access</Label>
                    <p className="text-xs text-muted-foreground">
                      Enable if files should be publicly accessible (e.g., organisation logos for external websites)
                    </p>
                  </div>
                  <Switch
                    checked={publicAccess}
                    onCheckedChange={setPublicAccess}
                    data-testid="switch-public-access"
                  />
                </div>

                <Label>Allowed File Types *</Label>
                <div className="grid grid-cols-1 gap-2 max-h-[200px] overflow-y-auto border rounded-lg p-3">
                  {ALLOWED_FILE_TYPES.map((fileType) => {
                    const IconComponent = fileType.icon;
                    const isChecked = allowedFileTypes.includes(fileType.value);
                    return (
                      <div 
                        key={fileType.value} 
                        className={`flex items-center gap-3 p-2 rounded-lg transition-colors ${
                          isChecked ? 'bg-blue-50 border border-blue-200' : 'bg-white'
                        }`}
                      >
                        <Checkbox
                          id={`file-type-${fileType.value}`}
                          checked={isChecked}
                          onCheckedChange={(checked) => {
                            if (checked) {
                              setAllowedFileTypes(prev => [...prev, fileType.value]);
                            } else {
                              setAllowedFileTypes(prev => prev.filter(t => t !== fileType.value));
                            }
                          }}
                          data-testid={`checkbox-file-type-${fileType.value}`}
                        />
                        <IconComponent className="w-4 h-4 text-slate-500" />
                        <div className="flex-1">
                          <span className="text-sm font-medium">
                            {fileType.label}
                          </span>
                          <p className="text-xs text-slate-400">{fileType.extension}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {allowedFileTypes.length > 0 && (
                  <p className="text-xs text-slate-500">
                    Selected: {allowedFileTypes.map(t => ALLOWED_FILE_TYPES.find(ft => ft.value === t)?.label).filter(Boolean).join(', ')}
                  </p>
                )}
              </div>
            )}

            {fieldType === 'country' && (
              <div className="space-y-3">
                <Label className="text-xs font-medium">Country Options</Label>
                
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="all-countries"
                    checked={allCountries}
                    onCheckedChange={(checked) => {
                      setAllCountries(checked);
                      if (checked) setSelectedCountries([]);
                    }}
                    data-testid="checkbox-all-countries"
                  />
                  <Label htmlFor="all-countries" className="text-xs">
                    Include all countries
                  </Label>
                </div>

                {!allCountries && (
                  <div className="space-y-2">
                    <Label className="text-xs text-slate-500">Select countries to include:</Label>
                    <div className="max-h-[200px] overflow-y-auto border rounded-lg p-2 space-y-1">
                      {COUNTRIES.map((country) => (
                        <div key={country.code} className="flex items-center gap-2">
                          <Checkbox
                            id={`country-${country.code}`}
                            checked={selectedCountries.includes(country.code)}
                            onCheckedChange={(checked) => {
                              if (checked) {
                                setSelectedCountries([...selectedCountries, country.code]);
                              } else {
                                setSelectedCountries(selectedCountries.filter(c => c !== country.code));
                              }
                            }}
                            data-testid={`checkbox-country-${country.code}`}
                          />
                          <Label htmlFor={`country-${country.code}`} className="text-xs">
                            {country.name}
                          </Label>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-slate-500">
                      {selectedCountries.length} countries selected
                    </p>
                  </div>
                )}

                <div className="space-y-2">
                  <Label className="text-xs">Default Country</Label>
                  <Select
                    value={defaultCountry || '__none__'}
                    onValueChange={(value) => setDefaultCountry(value === '__none__' ? '' : value)}
                  >
                    <SelectTrigger data-testid="select-default-country">
                      <SelectValue placeholder="No default" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">No default</SelectItem>
                      {(allCountries ? COUNTRIES : COUNTRIES.filter(c => selectedCountries.includes(c.code))).map((country) => (
                        <SelectItem key={country.code} value={country.code}>
                          {country.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            {fieldType === 'countries' && (
              <div className="space-y-3">
                <Label className="text-xs font-medium">Countries Options (Multi-Select)</Label>
                
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="all-countries-multi"
                    checked={allCountries}
                    onCheckedChange={(checked) => {
                      setAllCountries(checked);
                      if (checked) setSelectedCountries([]);
                    }}
                    data-testid="checkbox-all-countries-multi"
                  />
                  <Label htmlFor="all-countries-multi" className="text-xs">
                    Include all countries
                  </Label>
                </div>

                {!allCountries && (
                  <div className="space-y-2">
                    <Label className="text-xs text-slate-500">Select countries to include:</Label>
                    <div className="max-h-[200px] overflow-y-auto border rounded-lg p-2 space-y-1">
                      {COUNTRIES.map((country) => (
                        <div key={country.code} className="flex items-center gap-2">
                          <Checkbox
                            id={`countries-${country.code}`}
                            checked={selectedCountries.includes(country.code)}
                            onCheckedChange={(checked) => {
                              if (checked) {
                                setSelectedCountries([...selectedCountries, country.code]);
                              } else {
                                setSelectedCountries(selectedCountries.filter(c => c !== country.code));
                              }
                            }}
                            data-testid={`checkbox-countries-${country.code}`}
                          />
                          <Label htmlFor={`countries-${country.code}`} className="text-xs">
                            {country.name}
                          </Label>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-slate-500">
                      {selectedCountries.length} countries selected
                    </p>
                  </div>
                )}

                <div className="space-y-2">
                  <Label className="text-xs">Default Countries</Label>
                  <div className="max-h-[150px] overflow-y-auto border rounded-lg p-2 space-y-1">
                    {(allCountries ? COUNTRIES : COUNTRIES.filter(c => selectedCountries.includes(c.code))).map((country) => (
                      <div key={country.code} className="flex items-center gap-2">
                        <Checkbox
                          id={`default-countries-${country.code}`}
                          checked={defaultCountries.includes(country.code)}
                          onCheckedChange={(checked) => {
                            if (checked) {
                              setDefaultCountries([...defaultCountries, country.code]);
                            } else {
                              setDefaultCountries(defaultCountries.filter(c => c !== country.code));
                            }
                          }}
                          data-testid={`checkbox-default-countries-${country.code}`}
                        />
                        <Label htmlFor={`default-countries-${country.code}`} className="text-xs">
                          {country.name}
                        </Label>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-slate-500">
                    {defaultCountries.length} default countries selected
                  </p>
                </div>
              </div>
            )}

            {(fieldType === 'picklist' || fieldType === 'dropdown') && (
              <div className="space-y-3">
                <Label>Options (Optional)</Label>
                <p className="text-xs text-slate-500 -mt-1">
                  Leave empty if values will be unique per {entityScope === 'member' ? 'member' : 'organisation'} (e.g., approved domains, custom tags). Drag to reorder.
                </p>
                
                {fieldOptions.length > 0 && (
                  <DragDropContext onDragEnd={handleOptionDragEnd}>
                    <Droppable droppableId="options-list">
                      {(provided) => (
                        <div
                          {...provided.droppableProps}
                          ref={provided.innerRef}
                          className="space-y-2"
                        >
                          {fieldOptions.map((option, index) => (
                            <Draggable key={`option-${index}`} draggableId={`option-${index}`} index={index}>
                              {(provided, snapshot) => (
                                <div 
                                  ref={provided.innerRef}
                                  {...provided.draggableProps}
                                  className={`flex items-center gap-2 p-2 bg-slate-50 rounded border ${
                                    snapshot.isDragging ? 'shadow-lg border-blue-300' : ''
                                  }`}
                                >
                                  <div
                                    {...provided.dragHandleProps}
                                    className="cursor-grab active:cursor-grabbing p-1 hover:bg-slate-200 rounded"
                                  >
                                    <GripVertical className="w-3 h-3 text-slate-400" />
                                  </div>
                                  <div className="grid flex-1 grid-cols-1 gap-2 sm:grid-cols-2">
                                    <div>
                                      <Label className="text-xs text-slate-500">Visible name</Label>
                                      <Input
                                        value={option.label}
                                        onChange={(event) => setFieldOptions(current =>
                                          current.map((item, position) => position === index
                                            ? { ...resolveOption(item), label: event.target.value }
                                            : item)
                                        )}
                                        placeholder="Visible name"
                                        data-testid={`input-option-visible-name-${index}`}
                                      />
                                    </div>
                                    <div>
                                      <Label className="text-xs text-slate-500">Stored value (preserved)</Label>
                                      <Input
                                        value={option.value}
                                        readOnly
                                        className="bg-slate-100 font-mono text-xs"
                                        data-testid={`input-option-stored-value-${index}`}
                                      />
                                    </div>
                                  </div>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    onClick={() => handleRemoveOption(index)}
                                    className="h-6 w-6"
                                  >
                                    <X className="w-3 h-3" />
                                  </Button>
                                </div>
                              )}
                            </Draggable>
                          ))}
                          {provided.placeholder}
                        </div>
                      )}
                    </Droppable>
                  </DragDropContext>
                )}

                <div className="flex gap-2">
                  <Input
                    value={newOptionValue}
                    onChange={(e) => setNewOptionValue(e.target.value)}
                    placeholder="Value"
                    className="flex-1"
                    data-testid="input-option-value"
                  />
                  <Input
                    value={newOptionLabel}
                    onChange={(e) => setNewOptionLabel(e.target.value)}
                    placeholder="Label (optional)"
                    className="flex-1"
                    data-testid="input-option-label"
                  />
                  <Button 
                    type="button" 
                    variant="outline" 
                    onClick={handleAddOption}
                    data-testid="button-add-option"
                  >
                    Add
                  </Button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between p-3 bg-slate-50 rounded-lg border">
              <div>
                <Label htmlFor="fieldRequired" className="cursor-pointer">Required Field</Label>
                <p className="text-xs text-slate-500 mt-0.5">
                  {entityScope === 'member' ? 'Members' : 'Organisations'} must fill in this field
                </p>
              </div>
              <Switch
                id="fieldRequired"
                checked={fieldRequired}
                onCheckedChange={setFieldRequired}
                data-testid="switch-field-required"
              />
            </div>

            {fieldType === 'textarea' && (
              <div className="p-3 bg-blue-50 rounded-lg border border-blue-200 space-y-3">
                <Label className="text-sm font-medium text-blue-800">Character Limits (Optional)</Label>
                <p className="text-xs text-blue-600 -mt-1">
                  Set minimum and/or maximum number of characters allowed
                </p>
                <div className="flex gap-4">
                  <div className="flex-1 space-y-1">
                    <Label htmlFor="minLength" className="text-xs">Minimum</Label>
                    <Input
                      id="minLength"
                      type="number"
                      min="0"
                      value={minLength}
                      onChange={(e) => setMinLength(e.target.value)}
                      placeholder="No min"
                      data-testid="input-min-length"
                    />
                  </div>
                  <div className="flex-1 space-y-1">
                    <Label htmlFor="maxLength" className="text-xs">Maximum</Label>
                    <Input
                      id="maxLength"
                      type="number"
                      min="1"
                      value={maxLength}
                      onChange={(e) => setMaxLength(e.target.value)}
                      placeholder="No max"
                      data-testid="input-max-length"
                    />
                  </div>
                </div>
              </div>
            )}

            {fieldType === 'picklist' && (
              <div className="p-3 bg-blue-50 rounded-lg border border-blue-200 space-y-3">
                <Label className="text-sm font-medium text-blue-800">Selection Limits (Optional)</Label>
                <p className="text-xs text-blue-600 -mt-1">
                  Set minimum and/or maximum number of options users can select
                </p>
                <div className="flex gap-4">
                  <div className="flex-1 space-y-1">
                    <Label htmlFor="minSelections" className="text-xs">Minimum</Label>
                    <Input
                      id="minSelections"
                      type="number"
                      min="0"
                      value={minSelections}
                      onChange={(e) => setMinSelections(e.target.value)}
                      placeholder="No min"
                      data-testid="input-min-selections"
                    />
                  </div>
                  <div className="flex-1 space-y-1">
                    <Label htmlFor="maxSelections" className="text-xs">Maximum</Label>
                    <Input
                      id="maxSelections"
                      type="number"
                      min="1"
                      value={maxSelections}
                      onChange={(e) => setMaxSelections(e.target.value)}
                      placeholder="No max"
                      data-testid="input-max-selections"
                    />
                  </div>
                </div>
              </div>
            )}

            {(fieldType === 'picklist' || fieldType === 'dropdown' || fieldType === 'country' || fieldType === 'countries' || fieldType === 'boolean') && (
              <div className="p-3 bg-purple-50 rounded-lg border border-purple-200 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <Label htmlFor="fieldFilterable" className="cursor-pointer flex items-center gap-2">
                      <Filter className="w-4 h-4 text-purple-600" />
                      Use as Directory Filter
                    </Label>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Show this field as a dropdown filter in the {entityScope === 'member' ? 'Member' : 'Organisation'} Directory
                    </p>
                  </div>
                  <Switch
                    id="fieldFilterable"
                    checked={fieldFilterable}
                    onCheckedChange={(checked) => {
                      setFieldFilterable(checked);
                      if (!checked) setFieldFilterMultiSelect(false);
                    }}
                    data-testid="switch-field-filterable"
                  />
                </div>
                {fieldFilterable && fieldType !== 'boolean' && (
                  <div className="flex items-center justify-between pt-3 border-t border-purple-200">
                    <div>
                      <Label htmlFor="fieldFilterMultiSelect" className="cursor-pointer">
                        Allow multiple selection
                      </Label>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Let visitors pick more than one value; records matching any selected value are shown.
                      </p>
                    </div>
                    <Switch
                      id="fieldFilterMultiSelect"
                      checked={fieldFilterMultiSelect}
                      onCheckedChange={setFieldFilterMultiSelect}
                      data-testid="switch-field-filter-multi-select"
                    />
                  </div>
                )}
              </div>
            )}

            {entityScope === 'organization' && (
              <div className="space-y-3 p-3 bg-slate-50 rounded-lg border border-slate-200">
                <Label className="text-sm font-medium">Display Locations</Label>
                <p className="text-xs text-slate-500 -mt-1">
                  Choose where this field should be displayed
                </p>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <Label htmlFor="showInMyOrg" className="cursor-pointer text-sm">My Organisation</Label>
                      <p className="text-xs text-slate-400">Member's own organisation page</p>
                    </div>
                    <Switch
                      id="showInMyOrg"
                      checked={showInMyOrganisation}
                      onCheckedChange={setShowInMyOrganisation}
                      data-testid="switch-show-my-org"
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <Label htmlFor="showInAdminColumn" className="cursor-pointer text-sm">Show as column in CRM list</Label>
                      <p className="text-xs text-slate-400">Available as a column in the Admin organisations CRM table</p>
                    </div>
                    <Switch
                      id="showInAdminColumn"
                      checked={showInAdminColumn}
                      onCheckedChange={setShowInAdminColumn}
                      data-testid="switch-show-admin-column"
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <Label htmlFor="showInAdminFilter" className="cursor-pointer text-sm">Show as filter in CRM list</Label>
                      <p className="text-xs text-slate-400">Appears in the filter sidebar on the Admin organisations CRM page</p>
                    </div>
                    <Switch
                      id="showInAdminFilter"
                      checked={showInAdminFilter}
                      onCheckedChange={setShowInAdminFilter}
                      data-testid="switch-show-admin-filter"
                    />
                  </div>
                </div>
                <div className="mt-3 pt-3 border-t border-slate-200">
                  <Label className="text-sm font-medium">Directory Visibility</Label>
                  <p className="text-xs text-slate-500 mt-0.5 mb-2">
                    Select which directories should display this field on their cards
                  </p>
                  <div className="space-y-2">
                    {renderDirectoryRow('main', 'Main Organisation Directory', 'main')}
                    {dynamicDirectories.map(dir => renderDirectoryRow(dir.id, dir.name, dir.id))}
                    {dynamicDirectories.length === 0 && (
                      <p className="text-xs text-slate-400 italic">No dynamic directories configured for organisations</p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {entityScope === 'organization_group' && (
              <div className="space-y-3 p-3 bg-slate-50 rounded-lg border border-slate-200">
                <Label className="text-sm font-medium">Groups List Visibility</Label>
                <p className="text-xs text-slate-500 -mt-1">
                  Control whether this field appears in the Organisation Groups list
                </p>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <Label htmlFor="showGroupAdminColumn" className="cursor-pointer text-sm">Show as column in Groups list</Label>
                      <p className="text-xs text-slate-400">Displays this field's value alongside each group in the list</p>
                    </div>
                    <Switch
                      id="showGroupAdminColumn"
                      checked={showInAdminColumn}
                      onCheckedChange={setShowInAdminColumn}
                      data-testid="switch-show-group-admin-column"
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <Label htmlFor="showGroupAdminFilter" className="cursor-pointer text-sm">Show as filter in Groups list</Label>
                      <p className="text-xs text-slate-400">Appears as a filter control above the Organisation Groups list</p>
                    </div>
                    <Switch
                      id="showGroupAdminFilter"
                      checked={showInAdminFilter}
                      onCheckedChange={setShowInAdminFilter}
                      data-testid="switch-show-group-admin-filter"
                    />
                  </div>
                </div>
              </div>
            )}

            {entityScope === 'member' && (
              <div className="space-y-3 p-3 bg-slate-50 rounded-lg border border-slate-200">
                <Label className="text-sm font-medium">Display Locations</Label>
                <p className="text-xs text-slate-500 -mt-1">
                  Choose where this field should be displayed
                </p>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <Label htmlFor="showInMyPrefs" className="cursor-pointer text-sm">My Preferences</Label>
                      <p className="text-xs text-slate-400">Member's own preferences page</p>
                    </div>
                    <Switch
                      id="showInMyPrefs"
                      checked={showInMyPreferences}
                      onCheckedChange={setShowInMyPreferences}
                      data-testid="switch-show-my-prefs"
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <Label htmlFor="showInMemberAdminColumn" className="cursor-pointer text-sm">Show as column in CRM list</Label>
                      <p className="text-xs text-slate-400">Available as a column in the Admin members CRM table</p>
                    </div>
                    <Switch
                      id="showInMemberAdminColumn"
                      checked={showInMemberAdminColumn}
                      onCheckedChange={setShowInMemberAdminColumn}
                      data-testid="switch-show-member-admin-column"
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <Label htmlFor="showInMemberAdminFilter" className="cursor-pointer text-sm">Show as filter in CRM list</Label>
                      <p className="text-xs text-slate-400">Appears in the filter sidebar on the Admin members CRM page</p>
                    </div>
                    <Switch
                      id="showInMemberAdminFilter"
                      checked={showInMemberAdminFilter}
                      onCheckedChange={setShowInMemberAdminFilter}
                      data-testid="switch-show-member-admin-filter"
                    />
                  </div>
                </div>
                <div className="mt-3 pt-3 border-t border-slate-200">
                  <Label className="text-sm font-medium">Directory Visibility</Label>
                  <p className="text-xs text-slate-500 mt-0.5 mb-2">
                    Select which directories should display this field on their cards
                  </p>
                  <div className="space-y-2">
                    {renderDirectoryRow('main', 'Main Member Directory', 'main-member')}
                    {dynamicDirectories.map(dir => renderDirectoryRow(dir.id, dir.name, `member-${dir.id}`))}
                    {dynamicDirectories.length === 0 && (
                      <p className="text-xs text-slate-400 italic">No dynamic directories configured for members</p>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="flex-shrink-0">
            <Button variant="outline" onClick={resetForm} data-testid="button-cancel-field">
              Cancel
            </Button>
            <Button 
              onClick={handleSubmit}
              disabled={createFieldMutation.isPending || updateFieldMutation.isPending}
              className="bg-blue-600 hover:bg-blue-700"
              data-testid="button-save-field"
            >
              {(createFieldMutation.isPending || updateFieldMutation.isPending) ? (
                <Loader2 className="w-4 h-4 animate-spin mr-2" />
              ) : null}
              {editingField ? 'Update Field' : 'Create Field'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

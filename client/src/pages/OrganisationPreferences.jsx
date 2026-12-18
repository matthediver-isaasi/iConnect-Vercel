import { useState, useEffect, useCallback, useRef } from "react";
import { subscribeRoleSettingsCopy } from "@/lib/roleSettingsCopy";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Loader2, Building2, Shield, Save, GripVertical, Star, X } from "lucide-react";
import { toast } from "sonner";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { createPageUrl } from "@/utils";
import { DragDropContext, Droppable, Draggable } from "@hello-pangea/dnd";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import PermissionMatrix from "@/components/PermissionMatrix";

const HEADER_FIELDS = [
  { key: 'name', label: 'Organisation Name', description: 'The name of the organisation (shown in header)' },
  { key: 'description', label: 'Description', description: 'Organisation description/about (shown in header)' },
  { key: 'logo_url', label: 'Logo', description: 'Organisation logo image (shown in header)' },
];

const MAX_FEATURED_ROLES = 5;

const CONTACT_FIELDS = [
  { key: 'phone', label: 'Phone Number', description: 'Contact phone number' },
  { key: 'website_url', label: 'Website', description: 'Organisation website URL' },
  { key: 'invoicing_email', label: 'Invoicing Email', description: 'Email for invoicing purposes' },
  { key: 'invoicing_address', label: 'Invoicing Address', description: 'Address for invoicing' },
];

export default function OrganisationPreferencesPage() {
  const { isFeatureExcluded, isAccessReady } = useMemberAccess();
  const [accessChecked, setAccessChecked] = useState(false);
  const [permissionsByRole, setPermissionsByRole] = useState({});
  const [hasChanges, setHasChanges] = useState(false);
  const [changedRoleIds, setChangedRoleIds] = useState(new Set());
  const [permissionsStale, setPermissionsStale] = useState(false);
  const permissionCopyRevision = useRef(0);
  const permissionDraftStale = useRef(false);
  useEffect(() => subscribeRoleSettingsCopy(() => {
    // Lock synchronously, including callbacks captured before the copy event.
    // A failed reload must never leave an old organisation draft saveable.
    permissionDraftStale.current = true;
    permissionCopyRevision.current += 1;
    setPermissionsStale(true);
    setPermissionsByRole({});
    setHasChanges(false);
    setChangedRoleIds(new Set());
    toast.info('Role settings changed. Unsaved organisation permission edits were discarded; reload permissions before editing.');
  }), []);
  const [orderedContactFields, setOrderedContactFields] = useState(CONTACT_FIELDS);
  const [orderedCustomFields, setOrderedCustomFields] = useState([]);
  const [featuredRoleIds, setFeaturedRoleIds] = useState([]);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (isAccessReady) {
      if (isFeatureExcluded('page_admin_OrganisationPreferences')) {
        window.location.href = createPageUrl('Events');
      } else {
        setAccessChecked(true);
      }
    }
  }, [isFeatureExcluded, isAccessReady]);

  const { data: roles = [], isLoading: rolesLoading } = useQuery({
    queryKey: ['roles'],
    queryFn: () => base44.entities.Role.list(),
    enabled: accessChecked,
  });

  const { data: orgCustomFields = [] } = useQuery({
    queryKey: ['org-preference-fields'],
    queryFn: async () => {
      const fields = await base44.entities.PreferenceField.list({
        filter: { is_active: true, entity_scope: 'organization' },
        sort: { display_order: 'asc' }
      });
      return (fields || []).filter(f => f.entity_scope === 'organization');
    },
    enabled: accessChecked,
  });

  const { data: fieldOrderSettings } = useQuery({
    queryKey: ['org-field-order-settings'],
    queryFn: async () => {
      const settings = await base44.entities.SystemSettings.list({
        filter: { setting_key: 'organization_field_order' }
      });
      if (settings && settings.length > 0) {
        try {
          return JSON.parse(settings[0].setting_value);
        } catch {
          return null;
        }
      }
      return null;
    },
    enabled: accessChecked,
  });

  const { data: featuredRolesSettings } = useQuery({
    queryKey: ['org-team-overview-roles-settings'],
    queryFn: async () => {
      const settings = await base44.entities.SystemSettings.list({
        filter: { setting_key: 'organization_team_overview_roles' }
      });
      if (settings && settings.length > 0) {
        try {
          const parsed = JSON.parse(settings[0].setting_value);
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      }
      return [];
    },
    enabled: accessChecked,
  });

  const { data: bulkPermissions, isLoading: permissionsLoading, error: permissionsError, refetch: refetchPermissions } = useQuery({
    queryKey: ['bulk-org-field-permissions'],
    queryFn: async ({ signal }) => {
      const revision = permissionCopyRevision.current;
      const response = await fetch('/api/roles/bulk-field-permissions?type=organization', {
        credentials: 'include',
        signal,
      });
      if (!response.ok) throw new Error('Failed to fetch permissions');
      const permissions = await response.json();
      if (!signal.aborted && revision === permissionCopyRevision.current) {
        setPermissionsByRole(permissions);
        setHasChanges(false);
        setChangedRoleIds(new Set());
        permissionDraftStale.current = false;
        setPermissionsStale(false);
      }
      return permissions;
    },
    enabled: accessChecked,
  });

  useEffect(() => {
    if (bulkPermissions && !permissionDraftStale.current) {
      setPermissionsByRole(bulkPermissions);
      setHasChanges(false);
      setChangedRoleIds(new Set());
    }
  }, [bulkPermissions]);

  useEffect(() => {
    if (fieldOrderSettings?.contactFieldOrder) {
      const orderedKeys = fieldOrderSettings.contactFieldOrder;
      const reordered = orderedKeys
        .map(key => CONTACT_FIELDS.find(f => f.key === key))
        .filter(Boolean);
      const remaining = CONTACT_FIELDS.filter(f => !orderedKeys.includes(f.key));
      setOrderedContactFields([...reordered, ...remaining]);
    } else {
      setOrderedContactFields(CONTACT_FIELDS);
    }
  }, [fieldOrderSettings]);

  useEffect(() => {
    if (orgCustomFields.length > 0) {
      if (fieldOrderSettings?.customFieldOrder) {
        const orderedIds = fieldOrderSettings.customFieldOrder;
        const reordered = orderedIds
          .map(id => orgCustomFields.find(f => f.id === id))
          .filter(Boolean);
        const remaining = orgCustomFields.filter(f => !orderedIds.includes(f.id));
        setOrderedCustomFields([...reordered, ...remaining]);
      } else {
        setOrderedCustomFields([...orgCustomFields].sort((a, b) => (a.display_order || 0) - (b.display_order || 0)));
      }
    }
  }, [orgCustomFields, fieldOrderSettings]);

  useEffect(() => {
    if (Array.isArray(featuredRolesSettings)) {
      setFeaturedRoleIds(featuredRolesSettings);
    }
  }, [featuredRolesSettings]);

  const saveFeaturedRolesMutation = useMutation({
    mutationFn: async (roleIds) => {
      const settings = await base44.entities.SystemSettings.list({
        filter: { setting_key: 'organization_team_overview_roles' }
      });
      const value = JSON.stringify(roleIds);
      if (settings && settings.length > 0) {
        await base44.entities.SystemSettings.update(settings[0].id, { setting_value: value });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'organization_team_overview_roles',
          setting_value: value,
          description: 'RBAC roles featured at the top of the Team Overview card on organisation detail views'
        });
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['org-team-overview-roles-settings'] });
      toast.success('Featured roles saved');
    },
    onError: () => {
      toast.error('Failed to save featured roles');
    }
  });

  const toggleFeaturedRole = (roleId) => {
    const targetId = String(roleId);
    const isSelected = featuredRoleIds.some(id => String(id) === targetId);
    if (!isSelected && featuredRoleIds.length >= MAX_FEATURED_ROLES) {
      toast.info(`You can feature a maximum of ${MAX_FEATURED_ROLES} roles`);
      return;
    }
    const next = isSelected
      ? featuredRoleIds.filter(id => String(id) !== targetId)
      : [...featuredRoleIds, roleId];
    setFeaturedRoleIds(next);
    saveFeaturedRolesMutation.mutate(next);
  };

  const handleFeaturedRoleDragEnd = (result) => {
    if (!result.destination || result.destination.index === result.source.index) return;
    const validIds = featuredRoleIds.filter(id => roles.some(r => String(r.id) === String(id)));
    const reordered = Array.from(validIds);
    const [moved] = reordered.splice(result.source.index, 1);
    reordered.splice(result.destination.index, 0, moved);
    setFeaturedRoleIds(reordered);
    saveFeaturedRolesMutation.mutate(reordered);
  };

  const saveOrderMutation = useMutation({
    mutationFn: async ({ contactFieldOrder, customFieldOrder }) => {
      const settings = await base44.entities.SystemSettings.list({
        filter: { setting_key: 'organization_field_order' }
      });
      const orderData = JSON.stringify({ contactFieldOrder, customFieldOrder });
      if (settings && settings.length > 0) {
        await base44.entities.SystemSettings.update(settings[0].id, { setting_value: orderData });
      } else {
        await base44.entities.SystemSettings.create({
          setting_key: 'organization_field_order',
          setting_value: orderData,
          description: 'Field display order for My Organisation page'
        });
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['org-field-order-settings'] });
    }
  });

  const updatePermissionsMutation = useMutation({
    mutationFn: async (permsToSave) => {
      const response = await fetch('/api/roles/bulk-field-permissions?type=organization', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ permissions: permsToSave })
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to update permissions');
      }
      return response.json();
    },
    onSuccess: () => {
      toast.success('Permissions saved successfully');
      setHasChanges(false);
      setChangedRoleIds(new Set());
      queryClient.invalidateQueries({ queryKey: ['bulk-org-field-permissions'] });
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to save permissions');
    }
  });

  const handlePermissionChange = useCallback((roleId, fieldKey, newPerm) => {
    if (permissionDraftStale.current) return;
    setPermissionsByRole(prev => ({
      ...prev,
      [roleId]: {
        ...(prev[roleId] || {}),
        [fieldKey]: newPerm
      }
    }));
    setChangedRoleIds(prev => new Set(prev).add(roleId));
    setHasChanges(true);
  }, []);

  const handleBulkFieldChange = useCallback((fieldKey, newPerm) => {
    if (permissionDraftStale.current) return;
    setPermissionsByRole(prev => {
      const next = { ...prev };
      roles.forEach(role => {
        next[role.id] = { ...(next[role.id] || {}), [fieldKey]: newPerm };
      });
      return next;
    });
    setChangedRoleIds(prev => {
      const next = new Set(prev);
      roles.forEach(r => next.add(r.id));
      return next;
    });
    setHasChanges(true);
  }, [roles]);

  const handleBulkRoleChange = useCallback((roleId, newPerm) => {
    if (permissionDraftStale.current) return;
    const allFieldKeys = [
      ...HEADER_FIELDS.map(f => f.key),
      ...CONTACT_FIELDS.map(f => f.key),
      ...orgCustomFields.map(f => f.id)
    ];
    setPermissionsByRole(prev => {
      const rolePerms = {};
      allFieldKeys.forEach(k => { rolePerms[k] = newPerm; });
      return { ...prev, [roleId]: rolePerms };
    });
    setChangedRoleIds(prev => new Set(prev).add(roleId));
    setHasChanges(true);
  }, [orgCustomFields]);

  const handleSave = () => {
    if (permissionDraftStale.current) return;
    const permsToSave = {};
    changedRoleIds.forEach(roleId => {
      permsToSave[roleId] = permissionsByRole[roleId] || {};
    });
    updatePermissionsMutation.mutate(permsToSave);
  };

  const handleDragEnd = (result) => {
    const { source, destination, type } = result;
    if (!destination) return;
    if (source.droppableId === destination.droppableId && source.index === destination.index) return;

    if (type === 'CONTACT_FIELDS') {
      const newFields = Array.from(orderedContactFields);
      const [removed] = newFields.splice(source.index, 1);
      newFields.splice(destination.index, 0, removed);
      setOrderedContactFields(newFields);
      saveOrderMutation.mutate({
        contactFieldOrder: newFields.map(f => f.key),
        customFieldOrder: orderedCustomFields.map(f => f.id)
      });
      toast.success('Field order updated');
    } else if (type === 'CUSTOM_FIELDS') {
      const newFields = Array.from(orderedCustomFields);
      const [removed] = newFields.splice(source.index, 1);
      newFields.splice(destination.index, 0, removed);
      setOrderedCustomFields(newFields);
      saveOrderMutation.mutate({
        contactFieldOrder: orderedContactFields.map(f => f.key),
        customFieldOrder: newFields.map(f => f.id)
      });
      toast.success('Field order updated');
    }
  };

  const fieldGroups = [
    { label: 'Header Fields', fields: HEADER_FIELDS },
    { label: 'Contact & Invoicing Fields', fields: orderedContactFields },
    ...(orderedCustomFields.length > 0
      ? [{ label: 'Custom Organisation Fields', fields: orderedCustomFields.map(f => ({ key: f.id, label: f.label, description: `${f.field_type} field` })) }]
      : [])
  ];

  if (!accessChecked) {
    return (
      <div className="min-h-screen p-4 md:p-8 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  return (
    <div className="min-h-screen p-4 md:p-8">
      <div className="max-w-[90rem] mx-auto">
        <div className="mb-6">
          <div className="flex items-center gap-3 mb-2">
            <Building2 className="w-8 h-8 text-blue-600" />
            <h1 className="text-3xl md:text-4xl font-bold text-slate-900" data-testid="text-page-title">
              Organisation Preferences
            </h1>
          </div>
          <p className="text-slate-600">
            Configure field permissions across all roles and manage field display order for the My Organisation page.
            {" "}These permissions govern profile viewing and editing, not directory publication.
            Website, Phone and Description are only published through Organisation Directory Settings
            (off by default); dynamic directories can separately inherit, show or hide them.
          </p>
        </div>

        <Tabs defaultValue="permissions" className="space-y-4">
          <TabsList data-testid="tabs-preferences">
            <TabsTrigger value="permissions" data-testid="tab-permissions">
              <Shield className="w-4 h-4 mr-1.5" />
              Permissions
            </TabsTrigger>
            <TabsTrigger value="field-order" data-testid="tab-field-order">
              <GripVertical className="w-4 h-4 mr-1.5" />
              Field Order
            </TabsTrigger>
            <TabsTrigger value="featured-roles" data-testid="tab-featured-roles">
              <Star className="w-4 h-4 mr-1.5" />
              Featured Roles
            </TabsTrigger>
          </TabsList>

          <TabsContent value="permissions">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between gap-4 flex-wrap">
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <Shield className="w-5 h-5" />
                      Role Permissions Matrix
                    </CardTitle>
                    <CardDescription>
                      Click any cell to cycle through permissions. Use the dropdown arrows for bulk changes.
                    </CardDescription>
                  </div>
                  {hasChanges && (
                    <Button
                      onClick={handleSave}
                      disabled={permissionsStale || updatePermissionsMutation.isPending}
                      data-testid="button-save-permissions"
                    >
                      {updatePermissionsMutation.isPending ? (
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      ) : (
                        <Save className="w-4 h-4 mr-2" />
                      )}
                      Save Changes
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                {permissionsError && <p role="alert" className="mb-3 text-sm text-red-700">
                  Unable to reload organisation field permissions. <Button variant="outline" onClick={() => refetchPermissions()}>Retry</Button>
                </p>}
                <PermissionMatrix
                  fieldGroups={fieldGroups}
                  roles={roles}
                  permissionsByRole={permissionsByRole}
                  onPermissionChange={handlePermissionChange}
                  onBulkFieldChange={handleBulkFieldChange}
                  onBulkRoleChange={handleBulkRoleChange}
                  isLoading={permissionsStale || permissionsLoading || rolesLoading || !orgCustomFields}
                />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="field-order">
            <DragDropContext onDragEnd={handleDragEnd}>
              <div className="space-y-6">
                <Card>
                  <CardHeader>
                    <CardTitle>Contact & Invoicing Fields</CardTitle>
                    <CardDescription>
                      Drag to reorder these fields in the contact details section. Header fields (Name, Description, Logo) are fixed.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <Droppable droppableId="contact-fields" type="CONTACT_FIELDS">
                      {(provided) => (
                        <div
                          ref={provided.innerRef}
                          {...provided.droppableProps}
                          className="space-y-2"
                        >
                          {orderedContactFields.map((field, index) => (
                            <Draggable key={field.key} draggableId={field.key} index={index}>
                              {(provided, snapshot) => (
                                <div
                                  ref={provided.innerRef}
                                  {...provided.draggableProps}
                                  className={`flex items-center gap-3 p-3 bg-slate-50 dark:bg-slate-800 rounded-lg ${
                                    snapshot.isDragging ? 'shadow-lg ring-2 ring-blue-500' : ''
                                  }`}
                                >
                                  <div
                                    {...provided.dragHandleProps}
                                    className="cursor-grab active:cursor-grabbing p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700"
                                    data-testid={`drag-handle-${field.key}`}
                                  >
                                    <GripVertical className="w-4 h-4 text-slate-400" />
                                  </div>
                                  <div>
                                    <p className="font-medium text-slate-900 dark:text-slate-100">{field.label}</p>
                                    <p className="text-sm text-slate-500 dark:text-slate-400">{field.description}</p>
                                  </div>
                                </div>
                              )}
                            </Draggable>
                          ))}
                          {provided.placeholder}
                        </div>
                      )}
                    </Droppable>
                  </CardContent>
                </Card>

                {orderedCustomFields.length > 0 && (
                  <Card>
                    <CardHeader>
                      <CardTitle>Custom Organisation Fields</CardTitle>
                      <CardDescription>
                        Drag to reorder custom fields.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <Droppable droppableId="custom-fields" type="CUSTOM_FIELDS">
                        {(provided) => (
                          <div
                            ref={provided.innerRef}
                            {...provided.droppableProps}
                            className="space-y-2"
                          >
                            {orderedCustomFields.map((field, index) => (
                              <Draggable key={field.id} draggableId={field.id} index={index}>
                                {(provided, snapshot) => (
                                  <div
                                    ref={provided.innerRef}
                                    {...provided.draggableProps}
                                    className={`flex items-center gap-3 p-3 bg-slate-50 dark:bg-slate-800 rounded-lg ${
                                      snapshot.isDragging ? 'shadow-lg ring-2 ring-blue-500' : ''
                                    }`}
                                  >
                                    <div
                                      {...provided.dragHandleProps}
                                      className="cursor-grab active:cursor-grabbing p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700"
                                      data-testid={`drag-handle-custom-${field.id}`}
                                    >
                                      <GripVertical className="w-4 h-4 text-slate-400" />
                                    </div>
                                    <div>
                                      <p className="font-medium text-slate-900 dark:text-slate-100">{field.label}</p>
                                      <p className="text-sm text-slate-500 dark:text-slate-400">{field.field_type} field</p>
                                    </div>
                                  </div>
                                )}
                              </Draggable>
                            ))}
                            {provided.placeholder}
                          </div>
                        )}
                      </Droppable>
                    </CardContent>
                  </Card>
                )}
              </div>
            </DragDropContext>
          </TabsContent>

          <TabsContent value="featured-roles">
            <Card>
              <CardHeader>
                <CardTitle>Featured Team Overview Roles</CardTitle>
                <CardDescription>
                  Choose up to {MAX_FEATURED_ROLES} roles to highlight at the top of each organisation's Team Overview card. Drag selected roles to set the order in which key contacts appear.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {rolesLoading ? (
                  <div className="flex items-center justify-center py-8">
                    <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
                  </div>
                ) : roles.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400">No roles available.</p>
                ) : (
                  <div className="space-y-5">
                    <p className="text-sm text-slate-500 dark:text-slate-400" data-testid="text-featured-roles-count">
                      {featuredRoleIds.length} of {MAX_FEATURED_ROLES} roles selected
                    </p>

                    {featuredRoleIds.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                            Selected Role Order
                          </h3>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            Drag to reorder
                          </span>
                        </div>
                        <DragDropContext onDragEnd={handleFeaturedRoleDragEnd}>
                          <Droppable droppableId="featured-roles-order">
                            {(provided) => (
                              <div
                                ref={provided.innerRef}
                                {...provided.droppableProps}
                                className="space-y-2"
                                data-testid="list-featured-roles-order"
                              >
                                {featuredRoleIds
                                  .map(id => roles.find(r => String(r.id) === String(id)))
                                  .filter(Boolean)
                                  .map((role, index) => (
                                    <Draggable
                                      key={String(role.id)}
                                      draggableId={`featured-role-${role.id}`}
                                      index={index}
                                      isDragDisabled={saveFeaturedRolesMutation.isPending}
                                    >
                                      {(dragProvided, snapshot) => (
                                        <div
                                          ref={dragProvided.innerRef}
                                          {...dragProvided.draggableProps}
                                          {...dragProvided.dragHandleProps}
                                          className={`flex items-center gap-3 p-3 rounded-md border transition-shadow ${
                                            snapshot.isDragging
                                              ? 'bg-blue-100 dark:bg-blue-900/50 border-blue-300 dark:border-blue-700 shadow-md'
                                              : 'bg-blue-50 dark:bg-blue-950/30 border-blue-100 dark:border-blue-900'
                                          }`}
                                          data-testid={`draggable-featured-role-${role.id}`}
                                        >
                                          <GripVertical className="w-4 h-4 text-blue-500 shrink-0 cursor-grab active:cursor-grabbing" />
                                          <span className="w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300 text-xs font-semibold flex items-center justify-center shrink-0">
                                            {index + 1}
                                          </span>
                                          <div className="min-w-0 flex-1">
                                            <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{role.name}</p>
                                            {role.description && (
                                              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{role.description}</p>
                                            )}
                                          </div>
                                          <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            className="h-7 w-7 p-0 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 shrink-0"
                                            disabled={saveFeaturedRolesMutation.isPending}
                                            onClick={() => toggleFeaturedRole(role.id)}
                                            aria-label={`Remove ${role.name}`}
                                            data-testid={`remove-featured-role-${role.id}`}
                                          >
                                            <X className="w-4 h-4" />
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
                      </div>
                    )}

                    <div className="space-y-2">
                      <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                        Available Roles
                      </h3>
                      {roles.map(role => {
                        const selectedIndex = featuredRoleIds.findIndex(id => String(id) === String(role.id));
                        const checked = selectedIndex !== -1;
                        const disabled = !checked && featuredRoleIds.length >= MAX_FEATURED_ROLES;
                        return (
                          <label
                            key={role.id}
                            className={`flex items-center gap-3 p-3 rounded-md bg-slate-50 dark:bg-slate-800 ${
                              disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover-elevate'
                            }`}
                            data-testid={`row-featured-role-${role.id}`}
                          >
                            <Checkbox
                              checked={checked}
                              disabled={disabled || saveFeaturedRolesMutation.isPending}
                              onCheckedChange={() => toggleFeaturedRole(role.id)}
                              data-testid={`checkbox-featured-role-${role.id}`}
                            />
                            <div className="min-w-0 flex-1">
                              <p className="font-medium text-slate-900 dark:text-slate-100">{role.name}</p>
                              {role.description && (
                                <p className="text-sm text-slate-500 dark:text-slate-400">{role.description}</p>
                              )}
                            </div>
                            {checked && (
                              <span className="text-xs font-medium text-blue-600 dark:text-blue-400 shrink-0">
                                #{selectedIndex + 1}
                              </span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}

import { useState, useMemo, useRef } from 'react';
import { usePortalNavigationScope, readNavigationRows } from "@/hooks/usePortalNavigation";
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { toast } from 'sonner';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import { 
  Plus, Pencil, Trash2, ChevronDown, ChevronRight, GripVertical,
  FolderTree, Save, RotateCcw, RefreshCw, AlertTriangle,
  Layers, Sparkles, Check, ChevronsUpDown, Info
} from 'lucide-react';
import { ROLE_ACCESS_MAP } from '@/lib/roleAccessMap';
import { useTenantBranding } from '@/contexts/TenantBrandingContext';
import { filterNmcRoleAccessMap, filterNmcRoleAccessItems, isNmcRoleAccessItem } from '@/lib/nmcRoleAccessVisibility.mjs';
import { BNMS_TENANT_ID } from '@/lib/nmcMembershipReport.mjs';

const ICON_OPTIONS = [
  'Calendar', 'CreditCard', 'Users', 'FileText', 'Briefcase', 'Layout',
  'ClipboardList', 'HelpCircle', 'Mail', 'Shield', 'Settings', 'BarChart3',
  'Award', 'Building', 'Globe', 'Lock', 'Key', 'Database', 'Folder'
];

// Extract all available keys from the default ROLE_ACCESS_MAP
const extractDefaultKeys = (accessMap) => {
  const modules = [];
  const pages = [];
  const features = [];
  
  for (const mod of accessMap) {
    modules.push({ id: mod.id, label: mod.label });
    // Extract module-level features
    for (const feature of mod.features || []) {
      features.push({ id: feature.id, label: feature.label, parentId: mod.id, parentLabel: mod.label });
    }
    for (const page of mod.pages || []) {
      pages.push({ id: page.id, label: page.label, parentId: mod.id, parentLabel: mod.label });
      for (const feature of page.features || []) {
        features.push({ id: feature.id, label: feature.label, parentId: page.id, parentLabel: page.label });
      }
    }
  }
  
  return { modules, pages, features };
};


// Keys that must be appended to every existing role's excluded_features
// when the corresponding access items are seeded/synced, so that newly
// introduced modules/pages default to disabled until an admin explicitly
// grants access on a per-role basis.
const ROLE_BACKFILL_EXCLUSION_KEYS = [
  'publications',
  'publications.briefmanagement',
  'cpd',
  'cpd.certificate-templates',
  'events.badge-templates',
  'events.print-stations',
  'events.announcements',
  'system.mobile-navigation',
  'sales',
];

const backfillRoleExclusionsForKeys = async (newKeys) => {
  const keys = (newKeys || []).filter(Boolean);
  if (keys.length === 0) return 0;

  const allRoles = await base44.entities.Role.list();
  let updatedCount = 0;

  for (const role of allRoles) {
    const current = Array.isArray(role.excluded_features) ? role.excluded_features : [];
    const toAdd = keys.filter((k) => !current.includes(k));
    if (toAdd.length === 0) continue;

    await base44.entities.Role.update(role.id, {
      excluded_features: [...current, ...toAdd],
    });
    updatedCount++;
  }

  return updatedCount;
};

// Combobox component for selecting item keys with autocomplete
function ItemKeyCombobox({ type, value, onChange, existingKeys = [], dynamicPages = [] }) {
  const { branding } = useTenantBranding();
  const defaultKeys = useMemo(
    () => extractDefaultKeys(filterNmcRoleAccessMap(ROLE_ACCESS_MAP, branding?.id)),
    [branding?.id],
  );
  const [open, setOpen] = useState(false);
  const [inputValue, setInputValue] = useState(value);
  
  // Get suggestions based on type
  const suggestions = useMemo(() => {
    let items = [];
    if (type === 'module') {
      items = defaultKeys.modules;
    } else if (type === 'page') {
      items = [...defaultKeys.pages, ...dynamicPages];
    } else if (type === 'feature') {
      items = defaultKeys.features;
    }
    // Filter out already used keys
    return items.filter(item => (branding?.id === BNMS_TENANT_ID || !isNmcRoleAccessItem(item))
      && (!existingKeys.includes(item.id) || item.id === value));
  }, [type, existingKeys, value, dynamicPages, defaultKeys, branding?.id]);

  const handleSelect = (selectedId) => {
    const item = suggestions.find(s => s.id === selectedId);
    setInputValue(selectedId);
    onChange(selectedId, item?.label || '');
    setOpen(false);
  };

  const handleInputChange = (newValue) => {
    setInputValue(newValue);
    onChange(newValue, '');
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal"
          data-testid="input-item-key"
        >
          <span className={value ? '' : 'text-muted-foreground'}>
            {value || `Select or type a ${type} key...`}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[400px] p-0" align="start">
        <Command>
          <CommandInput 
            placeholder={`Search ${type}s or type custom key...`}
            value={inputValue}
            onValueChange={(val) => {
              setInputValue(val);
              onChange(val, '');
            }}
          />
          <CommandList>
            <CommandEmpty>
              <div className="p-2 text-sm">
                <p className="text-muted-foreground mb-2">No matching {type} found in defaults.</p>
                {inputValue && (
                  <Button 
                    size="sm" 
                    variant="secondary" 
                    onClick={() => handleSelect(inputValue)}
                    className="w-full"
                  >
                    Use "{inputValue}" as custom key
                  </Button>
                )}
              </div>
            </CommandEmpty>
            <CommandGroup heading={`Available ${type}s from defaults`}>
              {suggestions.map((item) => (
                <CommandItem
                  key={item.id}
                  value={item.id}
                  onSelect={handleSelect}
                  className="flex flex-col items-start"
                >
                  <div className="flex items-center w-full">
                    <Check
                      className={`mr-2 h-4 w-4 ${value === item.id ? 'opacity-100' : 'opacity-0'}`}
                    />
                    <div className="flex-1">
                      <span className="font-medium">{item.label}</span>
                      {item.parentLabel && (
                        <span className="text-xs text-muted-foreground ml-2">
                          (in {item.parentLabel})
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="text-xs text-muted-foreground font-mono ml-6">{item.id}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export default function RoleAccessConfigManagement() {
  const navigationScope = usePortalNavigationScope();
  const { branding } = useTenantBranding();
  const tenantDefaults = useMemo(
    () => filterNmcRoleAccessMap(ROLE_ACCESS_MAP, branding?.id),
    [branding?.id],
  );
  const [showDialog, setShowDialog] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [expandedModules, setExpandedModules] = useState({});
  const [expandedPages, setExpandedPages] = useState({});
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const queryClient = useQueryClient();

  const { data: accessItems = [], isLoading, error } = useQuery({
    queryKey: ['role-access-items', ...(navigationScope || ['unverified'])],
    enabled: !!navigationScope,
    staleTime: Infinity,
    queryFn: () => readNavigationRows(() => base44.entities.RoleAccessItem.list()),
    retry: false,
  });
  const visibleAccessItems = useMemo(
    () => filterNmcRoleAccessItems(accessItems, branding?.id),
    [accessItems, branding?.id],
  );

  const { data: dynamicDirectoryPages = [] } = useQuery({
    queryKey: ['dynamic-directories-for-role-access'],
    queryFn: async () => {
      try {
        const directories = await base44.entities.DynamicDirectory.list({
          filter: { is_active: true }
        });
        return (directories || []).map(dir => ({
          id: `directory.${dir.slug}`,
          label: `Directory: ${dir.name}`,
          parentLabel: 'Dynamic'
        }));
      } catch {
        return [];
      }
    },
    staleTime: 60 * 1000,
  });

  const createMutation = useMutation({
    mutationFn: async (data) => {
      return base44.entities.RoleAccessItem.create(data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['role-access-items'] });
      setShowDialog(false);
      setEditingItem(null);
      toast.success('Item created successfully');
    },
    onError: (error) => {
      toast.error('Failed to create item: ' + error.message);
    }
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }) => {
      return base44.entities.RoleAccessItem.update(id, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['role-access-items'] });
      setShowDialog(false);
      setEditingItem(null);
      toast.success('Item updated successfully');
    },
    onError: (error) => {
      toast.error('Failed to update item: ' + error.message);
    }
  });

  const deleteMutation = useMutation({
    mutationFn: async (id) => {
      return base44.entities.RoleAccessItem.delete(id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['role-access-items'] });
      toast.success('Item deleted successfully');
    },
    onError: (error) => {
      toast.error('Failed to delete item: ' + error.message);
    }
  });

  const seedMutation = useMutation({
    mutationFn: async (items) => {
      for (const item of items) {
        await base44.entities.RoleAccessItem.create(item);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['role-access-items'] });
      toast.success('Configuration seeded from defaults');
    },
    onError: (error) => {
      toast.error('Failed to seed configuration: ' + error.message);
    }
  });

  const hierarchy = useMemo(() => {
    const modules = visibleAccessItems.filter(item => item.item_type === 'module')
      .sort((a, b) => (a.display_order || 0) - (b.display_order || 0));
    
    return modules.map(mod => {
      const pages = visibleAccessItems.filter(item => item.item_type === 'page' && item.parent_id === mod.id)
        .sort((a, b) => (a.display_order || 0) - (b.display_order || 0));
      
      return {
        ...mod,
        pages: pages.map(page => {
          const features = visibleAccessItems.filter(item => item.item_type === 'feature' && item.parent_id === page.id)
            .sort((a, b) => (a.display_order || 0) - (b.display_order || 0));
          return { ...page, features };
        })
      };
    });
  }, [visibleAccessItems]);

  const moduleOptions = useMemo(() => {
    return visibleAccessItems.filter(item => item.item_type === 'module');
  }, [visibleAccessItems]);

  const pageOptions = useMemo(() => {
    return visibleAccessItems.filter(item => item.item_type === 'page');
  }, [visibleAccessItems]);

  const handleAdd = (type, parentId = null) => {
    const siblings = accessItems.filter(item => 
      item.item_type === type && 
      (type === 'module' ? !item.parent_id : item.parent_id === parentId)
    );
    const maxOrder = siblings.length > 0 
      ? Math.max(...siblings.map(s => s.display_order || 0))
      : -1;

    setEditingItem({
      item_type: type,
      item_key: '',
      label: '',
      icon: type === 'module' ? 'Settings' : null,
      parent_id: parentId || null,
      display_order: maxOrder + 1,
      is_active: true
    });
    setShowDialog(true);
  };

  const handleEdit = (item) => {
    setEditingItem({ ...item });
    setShowDialog(true);
  };

  const handleDelete = (item) => {
    const hasChildren = accessItems.some(child => child.parent_id === item.id);
    if (hasChildren) {
      toast.error('Cannot delete item with children. Delete children first.');
      return;
    }
    if (confirm(`Delete "${item.label}"? This cannot be undone.`)) {
      deleteMutation.mutate(item.id);
    }
  };

  const handleSave = () => {
    if (branding?.id !== BNMS_TENANT_ID && isNmcRoleAccessItem(editingItem)) {
      toast.error('This report permission is not available for this workspace');
      return;
    }
    if (!editingItem.item_key || !editingItem.label) {
      toast.error('Item Key and Label are required');
      return;
    }

    if (editingItem.item_type === 'page' && !editingItem.parent_id) {
      toast.error('Please select a parent module');
      return;
    }

    if (editingItem.item_type === 'feature' && !editingItem.parent_id) {
      toast.error('Please select a parent page');
      return;
    }

    const data = {
      item_type: editingItem.item_type,
      item_key: editingItem.item_key,
      label: editingItem.label,
      icon: editingItem.icon || null,
      parent_id: editingItem.parent_id || null,
      display_order: editingItem.display_order || 0,
      is_active: editingItem.is_active !== false
    };

    if (editingItem.id) {
      updateMutation.mutate({ id: editingItem.id, data });
    } else {
      createMutation.mutate(data);
    }
  };

  const handleDragEnd = async (result) => {
    if (!result.destination) return;

    const { source, destination, type } = result;
    
    if (source.droppableId === destination.droppableId && source.index === destination.index) {
      return;
    }

    let items = [];
    
    if (type === 'module') {
      items = hierarchy.map(m => ({ ...m }));
    } else if (type === 'page') {
      const moduleId = source.droppableId.replace('pages-', '');
      const module = hierarchy.find(m => m.id === moduleId);
      if (!module) return;
      items = module.pages.map(p => ({ ...p }));
    } else if (type === 'feature') {
      const pageId = source.droppableId.replace('features-', '');
      for (const mod of hierarchy) {
        const page = mod.pages.find(p => p.id === pageId);
        if (page) {
          items = page.features.map(f => ({ ...f }));
          break;
        }
      }
    }

    const [removed] = items.splice(source.index, 1);
    items.splice(destination.index, 0, removed);

    const updates = items.map((item, index) => ({
      id: item.id,
      display_order: index
    }));

    try {
      for (const update of updates) {
        await base44.entities.RoleAccessItem.update(update.id, { display_order: update.display_order });
      }
      queryClient.invalidateQueries({ queryKey: ['role-access-items'] });
      toast.success('Order updated');
    } catch (err) {
      toast.error('Failed to update order: ' + err.message);
    }
  };

  const handleSeedFromDefaults = async () => {
    if (accessItems.length > 0) {
      setShowResetConfirm(true);
      return;
    }
    await seedFromDefaults();
  };

  const seedFromDefaults = async () => {
    const items = [];
    let moduleOrder = 0;

    for (const mod of tenantDefaults) {
      const moduleItem = {
        item_type: 'module',
        item_key: mod.id,
        label: mod.label,
        icon: mod.icon || 'Settings',
        parent_id: null,
        display_order: moduleOrder++,
        is_active: true
      };
      items.push(moduleItem);
    }

    await seedMutation.mutateAsync(items);

    const createdModules = await base44.entities.RoleAccessItem.list();

    const pageItems = [];
    for (const mod of tenantDefaults) {
      const createdModule = createdModules.find(m => m.item_key === mod.id);
      if (!createdModule) continue;

      let pageOrder = 0;
      for (const page of mod.pages) {
        pageItems.push({
          item_type: 'page',
          item_key: page.id,
          label: page.label,
          icon: null,
          parent_id: createdModule.id,
          display_order: pageOrder++,
          is_active: true
        });
      }
    }

    if (pageItems.length > 0) {
      await seedMutation.mutateAsync(pageItems);
    }

    const createdPages = await base44.entities.RoleAccessItem.list();

    const featureItems = [];
    for (const mod of tenantDefaults) {
      for (const page of mod.pages) {
        const createdPage = createdPages.find(p => p.item_key === page.id);
        if (!createdPage || !page.features) continue;

        let featureOrder = 0;
        for (const feature of page.features) {
          featureItems.push({
            item_type: 'feature',
            item_key: feature.id,
            label: feature.label,
            icon: null,
            parent_id: createdPage.id,
            display_order: featureOrder++,
            is_active: true
          });
        }
      }
    }

    if (featureItems.length > 0) {
      await seedMutation.mutateAsync(featureItems);
    }

    // Backfill newly introduced fail-closed keys onto every existing role's
    // excluded_features so the page is disabled by default for everyone.
    try {
      await backfillRoleExclusionsForKeys(ROLE_BACKFILL_EXCLUSION_KEYS);
      queryClient.invalidateQueries({ queryKey: ['roles'] });
    } catch (err) {
      console.error('Failed to backfill role exclusions for new modules:', err);
      toast.error('Seeded items, but failed to update some role exclusions: ' + (err?.message || err));
    }

    queryClient.invalidateQueries({ queryKey: ['role-access-items'] });
    setShowResetConfirm(false);
    toast.success('Configuration seeded from defaults');
  };

  const handleResetToDefaults = async () => {
    const features = accessItems.filter(i => i.item_type === 'feature');
    const pages = accessItems.filter(i => i.item_type === 'page');
    const modules = accessItems.filter(i => i.item_type === 'module');
    
    for (const item of [...features, ...pages, ...modules]) {
      await base44.entities.RoleAccessItem.delete(item.id);
    }
    await seedFromDefaults();
    setShowResetConfirm(false);
  };

  const handleSyncMissingFeatures = async () => {
    const existingKeys = new Set(accessItems.map(item => item.item_key));
    const itemsToCreate = [];

    for (const mod of tenantDefaults) {
      if (!existingKeys.has(mod.id)) {
        const siblings = accessItems.filter(item => item.item_type === 'module');
        const maxOrder = siblings.length > 0 ? Math.max(...siblings.map(s => s.display_order || 0)) : -1;
        itemsToCreate.push({
          item_type: 'module',
          item_key: mod.id,
          label: mod.label,
          icon: mod.icon || 'Settings',
          parent_id: null,
          display_order: maxOrder + 1 + itemsToCreate.filter(i => i.item_type === 'module').length,
          is_active: true
        });
      }
    }

    if (itemsToCreate.length > 0) {
      await seedMutation.mutateAsync(itemsToCreate);
    }

    const updatedItems = await base44.entities.RoleAccessItem.list();
    const updatedKeys = new Set(updatedItems.map(item => item.item_key));
    const pageItemsToCreate = [];

    for (const mod of tenantDefaults) {
      const dbModule = updatedItems.find(i => i.item_key === mod.id);
      if (!dbModule) continue;

      for (const page of mod.pages) {
        if (!updatedKeys.has(page.id)) {
          const siblings = updatedItems.filter(item => item.item_type === 'page' && item.parent_id === dbModule.id);
          const maxOrder = siblings.length > 0 ? Math.max(...siblings.map(s => s.display_order || 0)) : -1;
          pageItemsToCreate.push({
            item_type: 'page',
            item_key: page.id,
            label: page.label,
            icon: null,
            parent_id: dbModule.id,
            display_order: maxOrder + 1 + pageItemsToCreate.filter(i => i.parent_id === dbModule.id).length,
            is_active: true
          });
        }
      }
    }

    if (pageItemsToCreate.length > 0) {
      await seedMutation.mutateAsync(pageItemsToCreate);
    }

    const finalItems = await base44.entities.RoleAccessItem.list();
    const finalKeys = new Set(finalItems.map(item => item.item_key));
    const featureItemsToCreate = [];

    for (const mod of tenantDefaults) {
      for (const page of mod.pages) {
        const dbPage = finalItems.find(i => i.item_key === page.id);
        if (!dbPage || !page.features) continue;

        for (const feature of page.features) {
          if (!finalKeys.has(feature.id)) {
            const siblings = finalItems.filter(item => item.item_type === 'feature' && item.parent_id === dbPage.id);
            const maxOrder = siblings.length > 0 ? Math.max(...siblings.map(s => s.display_order || 0)) : -1;
            featureItemsToCreate.push({
              item_type: 'feature',
              item_key: feature.id,
              label: feature.label,
              icon: null,
              parent_id: dbPage.id,
              display_order: maxOrder + 1 + featureItemsToCreate.filter(i => i.parent_id === dbPage.id).length,
              is_active: true
            });
          }
        }
      }
    }

    if (featureItemsToCreate.length > 0) {
      await seedMutation.mutateAsync(featureItemsToCreate);
    }

    // Backfill role exclusions for the tracked Publications keys.
    // Two cases trigger backfill, both idempotent:
    //   1. Newly created in this sync run (key was not in existingKeys).
    //   2. Recovery: key already existed in access items but NO role has it
    //      excluded yet. This signals a previous backfill failed mid-run or
    //      was interrupted before reaching any role; safe to retry because
    //      no admin has had a chance to grant access yet.
    // If at least one role already has the key excluded, we leave it alone
    // to preserve any access an admin may have explicitly granted to others.
    const newlyAddedBackfillKeys = ROLE_BACKFILL_EXCLUSION_KEYS.filter(
      (key) => !existingKeys.has(key)
    );
    let recoveryBackfillKeys = [];
    const preExistingBackfillKeys = ROLE_BACKFILL_EXCLUSION_KEYS.filter(
      (key) => existingKeys.has(key)
    );
    if (preExistingBackfillKeys.length > 0) {
      try {
        const allRoles = await base44.entities.Role.list();
        recoveryBackfillKeys = preExistingBackfillKeys.filter((key) => {
          const anyRoleHasIt = allRoles.some(
            (r) => Array.isArray(r.excluded_features) && r.excluded_features.includes(key)
          );
          return !anyRoleHasIt;
        });
      } catch (err) {
        console.error('Failed to inspect roles for backfill recovery:', err);
      }
    }
    const keysToBackfill = [...newlyAddedBackfillKeys, ...recoveryBackfillKeys];
    if (keysToBackfill.length > 0) {
      try {
        await backfillRoleExclusionsForKeys(keysToBackfill);
        queryClient.invalidateQueries({ queryKey: ['roles'] });
      } catch (err) {
        console.error('Failed to backfill role exclusions during sync:', err);
        toast.error('Synced items, but failed to update some role exclusions: ' + (err?.message || err));
      }
    }

    queryClient.invalidateQueries({ queryKey: ['role-access-items'] });
    
    const totalAdded = itemsToCreate.length + pageItemsToCreate.length + featureItemsToCreate.length;
    if (totalAdded > 0) {
      toast.success(`Added ${totalAdded} missing item(s) from defaults`);
    } else {
      toast.info('All features are already synced');
    }
  };

  const toggleModule = (moduleId) => {
    setExpandedModules(prev => ({ ...prev, [moduleId]: !prev[moduleId] }));
  };

  const togglePage = (pageId) => {
    setExpandedPages(prev => ({ ...prev, [pageId]: !prev[pageId] }));
  };

  const getSelectedModuleLabel = (parentId) => {
    const mod = moduleOptions.find(m => m.id === parentId);
    return mod?.label || '';
  };

  const getSelectedPageLabel = (parentId) => {
    const page = pageOptions.find(p => p.id === parentId);
    return page?.label || '';
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    );
  }

  if (error) {
    const errorMessage = error?.message || String(error);
    const isTableNotFound = errorMessage.toLowerCase().includes('does not exist') || 
                            errorMessage.toLowerCase().includes('relation') ||
                            errorMessage.toLowerCase().includes('42p01');
    
    return (
      <Card className="m-6">
        <CardContent className="pt-6">
          <div className="flex items-center gap-2 text-warning dark:text-warning mb-4">
            <AlertTriangle className="h-5 w-5" />
            <span className="font-medium">{isTableNotFound ? 'Table not found' : 'Database Error'}</span>
          </div>
          <p className="text-sm text-red-600 dark:text-red-400 mb-4 font-mono bg-red-50 dark:bg-red-950 p-2 rounded">
            {errorMessage}
          </p>
          <p className="text-sm text-muted-foreground mb-4">
            {isTableNotFound 
              ? "The role_access_item table doesn't exist yet. Please create it in your Supabase database using the SQL below:"
              : "If this is a permissions error, you may need to update your RLS policies. The table creation SQL is below:"}
          </p>
          <pre className="bg-muted p-4 rounded-md text-xs overflow-x-auto mb-4">
{`CREATE TABLE role_access_item (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_type TEXT NOT NULL CHECK (item_type IN ('module', 'page', 'feature')),
  item_key TEXT NOT NULL,
  label TEXT NOT NULL,
  icon TEXT,
  parent_id UUID REFERENCES role_access_item(id) ON DELETE CASCADE,
  display_order INTEGER DEFAULT 0,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(item_key)
);

CREATE INDEX idx_role_access_item_type ON role_access_item(item_type);
CREATE INDEX idx_role_access_item_parent ON role_access_item(parent_id);

ALTER TABLE role_access_item ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow read access" ON role_access_item FOR SELECT USING (true);
CREATE POLICY "Allow full access" ON role_access_item FOR ALL USING (true);`}
          </pre>
          <p className="text-sm text-muted-foreground">
            After creating the table, refresh this page.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="p-6 space-y-6" data-testid="page-role-access-config">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <FolderTree className="h-6 w-6" />
            Role Access Configuration
          </h1>
          <p className="text-muted-foreground mt-1">
            Configure how modules, pages, and features are grouped in Role Management
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={handleSeedFromDefaults}
            disabled={seedMutation.isPending}
            data-testid="button-seed-defaults"
          >
            <RotateCcw className="h-4 w-4 mr-2" />
            {accessItems.length > 0 ? 'Reset to Defaults' : 'Seed from Defaults'}
          </Button>
          {accessItems.length > 0 && (
            <Button
              variant="outline"
              onClick={handleSyncMissingFeatures}
              disabled={seedMutation.isPending}
              data-testid="button-sync-missing"
            >
              <RefreshCw className="h-4 w-4 mr-2" />
              Sync Missing Features
            </Button>
          )}
          <Button onClick={() => handleAdd('module')} data-testid="button-add-module">
            <Plus className="h-4 w-4 mr-2" />
            Add Module
          </Button>
          <Button variant="secondary" onClick={() => handleAdd('page')} data-testid="button-add-page" disabled={moduleOptions.length === 0}>
            <Plus className="h-4 w-4 mr-2" />
            Add Page
          </Button>
          <Button variant="secondary" onClick={() => handleAdd('feature')} data-testid="button-add-feature" disabled={pageOptions.length === 0}>
            <Plus className="h-4 w-4 mr-2" />
            Add Feature
          </Button>
        </div>
      </div>

      {hierarchy.length === 0 ? (
        <Card>
          <CardContent className="pt-6">
            <div className="text-center py-8">
              <Layers className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
              <h3 className="font-medium mb-2">No Configuration Found</h3>
              <p className="text-sm text-muted-foreground mb-4">
                Start by seeding from the default configuration or add modules manually.
              </p>
              <Button onClick={handleSeedFromDefaults} data-testid="button-seed-empty">
                <Sparkles className="h-4 w-4 mr-2" />
                Seed from Defaults
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <DragDropContext onDragEnd={handleDragEnd}>
          <Droppable droppableId="modules" type="module">
            {(provided) => (
              <div 
                className="space-y-3"
                ref={provided.innerRef}
                {...provided.droppableProps}
              >
                {hierarchy.map((module, moduleIndex) => (
                  <Draggable key={module.id} draggableId={module.id} index={moduleIndex}>
                    {(provided, snapshot) => (
                      <Card 
                        ref={provided.innerRef}
                        {...provided.draggableProps}
                        className={`overflow-hidden ${snapshot.isDragging ? 'shadow-lg ring-2 ring-primary' : ''}`}
                      >
                        <div 
                          className="flex items-center gap-2 p-4 cursor-pointer hover-elevate"
                          onClick={() => toggleModule(module.id)}
                          data-testid={`module-${module.item_key}`}
                        >
                          <div {...provided.dragHandleProps} onClick={e => e.stopPropagation()}>
                            <GripVertical className="h-4 w-4 text-muted-foreground cursor-grab active:cursor-grabbing" />
                          </div>
                          {expandedModules[module.id] ? (
                            <ChevronDown className="h-4 w-4" />
                          ) : (
                            <ChevronRight className="h-4 w-4" />
                          )}
                          <Badge variant="default" className="bg-primary/20 text-primary border-0">
                            Module
                          </Badge>
                          <span className="font-medium flex-1">{module.label}</span>
                          <span className="text-xs text-muted-foreground font-mono">{module.item_key}</span>
                          <div className="flex gap-1" onClick={e => e.stopPropagation()}>
                            <Button size="icon" variant="ghost" onClick={() => handleEdit(module)} data-testid={`button-edit-${module.item_key}`}>
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button size="icon" variant="ghost" onClick={() => handleDelete(module)} data-testid={`button-delete-${module.item_key}`}>
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>

                        {expandedModules[module.id] && (
                          <div className="border-t bg-muted/30 p-4 pl-10">
                            <Button 
                              size="sm" 
                              variant="outline" 
                              onClick={() => handleAdd('page', module.id)}
                              className="mb-3"
                              data-testid={`button-add-page-${module.item_key}`}
                            >
                              <Plus className="h-3 w-3 mr-1" />
                              Add Page to {module.label}
                            </Button>

                            <Droppable droppableId={`pages-${module.id}`} type="page">
                              {(provided) => (
                                <div 
                                  className="space-y-2"
                                  ref={provided.innerRef}
                                  {...provided.droppableProps}
                                >
                                  {module.pages.map((page, pageIndex) => (
                                    <Draggable key={page.id} draggableId={page.id} index={pageIndex}>
                                      {(provided, snapshot) => (
                                        <div 
                                          ref={provided.innerRef}
                                          {...provided.draggableProps}
                                          className={`bg-background rounded-md border ${snapshot.isDragging ? 'shadow-lg ring-2 ring-blue-500' : ''}`}
                                        >
                                          <div 
                                            className="flex items-center gap-2 p-3 cursor-pointer hover-elevate"
                                            onClick={() => togglePage(page.id)}
                                            data-testid={`page-${page.item_key}`}
                                          >
                                            <div {...provided.dragHandleProps} onClick={e => e.stopPropagation()}>
                                              <GripVertical className="h-4 w-4 text-muted-foreground cursor-grab active:cursor-grabbing" />
                                            </div>
                                            {page.features?.length > 0 ? (
                                              expandedPages[page.id] ? (
                                                <ChevronDown className="h-4 w-4" />
                                              ) : (
                                                <ChevronRight className="h-4 w-4" />
                                              )
                                            ) : (
                                              <div className="w-4" />
                                            )}
                                            <Badge variant="secondary" className="bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300 border-0">
                                              Page
                                            </Badge>
                                            <span className="font-medium flex-1">{page.label}</span>
                                            <span className="text-xs text-muted-foreground font-mono">{page.item_key}</span>
                                            <div className="flex gap-1" onClick={e => e.stopPropagation()}>
                                              <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => handleEdit(page)}>
                                                <Pencil className="h-3 w-3" />
                                              </Button>
                                              <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => handleDelete(page)}>
                                                <Trash2 className="h-3 w-3" />
                                              </Button>
                                            </div>
                                          </div>

                                          {expandedPages[page.id] && (
                                            <div className="border-t bg-muted/20 p-3 pl-12">
                                              <Button 
                                                size="sm" 
                                                variant="outline" 
                                                onClick={() => handleAdd('feature', page.id)}
                                                className="mb-2 h-7 text-xs"
                                                data-testid={`button-add-feature-${page.item_key}`}
                                              >
                                                <Plus className="h-3 w-3 mr-1" />
                                                Add Feature to {page.label}
                                              </Button>

                                              <Droppable droppableId={`features-${page.id}`} type="feature">
                                                {(provided) => (
                                                  <div 
                                                    className="space-y-1"
                                                    ref={provided.innerRef}
                                                    {...provided.droppableProps}
                                                  >
                                                    {page.features?.map((feature, featureIndex) => (
                                                      <Draggable key={feature.id} draggableId={feature.id} index={featureIndex}>
                                                        {(provided, snapshot) => (
                                                          <div 
                                                            ref={provided.innerRef}
                                                            {...provided.draggableProps}
                                                            className={`flex items-center gap-2 p-2 bg-background rounded border ${snapshot.isDragging ? 'shadow-lg ring-2 ring-green-500' : ''}`}
                                                            data-testid={`feature-${feature.item_key}`}
                                                          >
                                                            <div {...provided.dragHandleProps}>
                                                              <GripVertical className="h-3 w-3 text-muted-foreground cursor-grab active:cursor-grabbing" />
                                                            </div>
                                                            <Badge variant="outline" className="text-xs bg-green-50 text-green-700 dark:bg-green-900 dark:text-green-300 border-0">
                                                              Feature
                                                            </Badge>
                                                            <span className="text-sm flex-1">{feature.label}</span>
                                                            <span className="text-xs text-muted-foreground font-mono">{feature.item_key}</span>
                                                            <div className="flex gap-1">
                                                              <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => handleEdit(feature)}>
                                                                <Pencil className="h-3 w-3" />
                                                              </Button>
                                                              <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => handleDelete(feature)}>
                                                                <Trash2 className="h-3 w-3" />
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
                                            </div>
                                          )}
                                        </div>
                                      )}
                                    </Draggable>
                                  ))}
                                  {provided.placeholder}
                                </div>
                              )}
                            </Droppable>
                          </div>
                        )}
                      </Card>
                    )}
                  </Draggable>
                ))}
                {provided.placeholder}
              </div>
            )}
          </Droppable>
        </DragDropContext>
      )}

      <Dialog open={showDialog} onOpenChange={(open) => { setShowDialog(open); if (!open) setEditingItem(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingItem?.id ? 'Edit' : 'Create'} {editingItem?.item_type === 'module' ? 'Module' : editingItem?.item_type === 'page' ? 'Page' : 'Feature'}
            </DialogTitle>
            <DialogDescription>
              {editingItem?.item_type === 'module' 
                ? 'Modules are top-level groupings that contain pages.'
                : editingItem?.item_type === 'page'
                ? 'Pages belong to modules and can contain features.'
                : 'Features are specific capabilities within a page.'}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            {editingItem?.item_type === 'page' && (
              <div className="space-y-2">
                <Label htmlFor="parent" className="flex items-center gap-1">
                  Parent Module <span className="text-destructive">*</span>
                </Label>
                <Select
                  value={editingItem?.parent_id || ''}
                  onValueChange={(value) => setEditingItem({ ...editingItem, parent_id: value })}
                >
                  <SelectTrigger data-testid="select-parent-module" className={!editingItem?.parent_id ? 'border-warning/50' : ''}>
                    <SelectValue placeholder="Select a module...">
                      {editingItem?.parent_id ? getSelectedModuleLabel(editingItem.parent_id) : 'Select a module...'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {moduleOptions.map(mod => (
                      <SelectItem key={mod.id} value={mod.id}>{mod.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!editingItem?.parent_id && (
                  <p className="text-xs text-warning">Please select a parent module</p>
                )}
              </div>
            )}

            {editingItem?.item_type === 'feature' && (
              <div className="space-y-2">
                <Label htmlFor="parent" className="flex items-center gap-1">
                  Parent Page <span className="text-destructive">*</span>
                </Label>
                <Select
                  value={editingItem?.parent_id || ''}
                  onValueChange={(value) => setEditingItem({ ...editingItem, parent_id: value })}
                >
                  <SelectTrigger data-testid="select-parent-page" className={!editingItem?.parent_id ? 'border-warning/50' : ''}>
                    <SelectValue placeholder="Select a page...">
                      {editingItem?.parent_id ? getSelectedPageLabel(editingItem.parent_id) : 'Select a page...'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {pageOptions.map(page => (
                      <SelectItem key={page.id} value={page.id}>{page.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!editingItem?.parent_id && (
                  <p className="text-xs text-warning">Please select a parent page</p>
                )}
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="item_key" className="flex items-center gap-2">
                Select or Enter Item Key
                <span className="text-xs text-muted-foreground font-normal">(from defaults or custom)</span>
              </Label>
              <ItemKeyCombobox
                type={editingItem?.item_type}
                value={editingItem?.item_key || ''}
                dynamicPages={dynamicDirectoryPages}
                onChange={(value, label) => {
                  setEditingItem({ 
                    ...editingItem, 
                    item_key: value,
                    label: label || editingItem?.label || ''
                  });
                }}
                existingKeys={accessItems.map(i => i.item_key)}
              />
              <div className="flex items-start gap-2 p-2 bg-blue-50 dark:bg-blue-950 rounded-md border border-blue-200 dark:border-blue-800">
                <Info className="h-4 w-4 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
                <p className="text-xs text-blue-700 dark:text-blue-300">
                  Select from default {editingItem?.item_type}s above, or type a custom key. 
                  Keys use dot notation (e.g., events.browse-events).
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="label">Label</Label>
              <Input
                id="label"
                value={editingItem?.label || ''}
                onChange={(e) => setEditingItem({ ...editingItem, label: e.target.value })}
                placeholder="Display name"
                data-testid="input-label"
              />
            </div>

            {editingItem?.item_type === 'module' && (
              <div className="space-y-2">
                <Label htmlFor="icon">Icon</Label>
                <Select
                  value={editingItem?.icon || 'Settings'}
                  onValueChange={(value) => setEditingItem({ ...editingItem, icon: value })}
                >
                  <SelectTrigger data-testid="select-icon">
                    <SelectValue placeholder="Select icon" />
                  </SelectTrigger>
                  <SelectContent>
                    {ICON_OPTIONS.map(icon => (
                      <SelectItem key={icon} value={icon}>{icon}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDialog(false)} data-testid="button-cancel">
              Cancel
            </Button>
            <Button 
              onClick={handleSave} 
              disabled={createMutation.isPending || updateMutation.isPending}
              data-testid="button-save"
            >
              <Save className="h-4 w-4 mr-2" />
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showResetConfirm} onOpenChange={setShowResetConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-warning">
              <AlertTriangle className="h-5 w-5" />
              Reset to Defaults?
            </DialogTitle>
            <DialogDescription>
              This will delete all existing configuration and replace it with the default structure from the codebase. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowResetConfirm(false)}>
              Cancel
            </Button>
            <Button 
              variant="destructive" 
              onClick={handleResetToDefaults}
              disabled={seedMutation.isPending || deleteMutation.isPending}
            >
              Reset to Defaults
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

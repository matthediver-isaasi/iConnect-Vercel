import { useGuidedWorkspace } from "@/hooks/useGuidedWorkspace";
import React, { useState, useMemo, useEffect } from "react";
import { DndContext, PointerSensor, KeyboardSensor, useSensor, useSensors, closestCenter } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import SortablePortalMenuItem from '@/components/SortablePortalMenuItem';
import { createPortalMenuOrderQueue } from '@/lib/portalMenuOrder';
import { getInternalReportMenuDestinations, internalReportDestination } from '@/lib/internalReportNavigation';
import { base44 } from "@/api/base44Client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { ChevronRight, ChevronDown, Plus, Pencil, Trash2, GripVertical, Users, Shield, Menu, Calendar, CreditCard, Ticket, Wallet, ShoppingCart, History, Sparkles, FileText, Briefcase, Settings, BookOpen, Building, HelpCircle, BarChart3, FileEdit, AtSign, FolderTree, Trophy, MousePointer2, Mail, Download, Check, ChevronsUpDown, Newspaper, PenLine, Home, Globe, Folder, Image, MessageSquare, Bell, Star, Heart, Eye, Link, ExternalLink, Tag, Award, Bookmark, Clock, Search, Phone, MapPin, Video, Music, Camera, Mic, Headphones, Tv, Radio, Rss, Share2, Gift, Zap, Target, Flag, Layers, Grid, List, Layout, Monitor, Smartphone, Tablet, Laptop, Server, Database, Cloud, Lock, Key, UserCheck, UserPlus, UserMinus, Users2, MessageCircle, Send, Inbox, Archive } from "lucide-react";
import { toast } from "sonner";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { usePortalNavigationScope, readNavigationRows } from "@/hooks/usePortalNavigation";
import { createPageUrl } from "@/utils";
import { ROLE_ACCESS_MAP } from "@/lib/roleAccessMap";
import { getSalesPortalPages } from "@/lib/salesNavigation";
import { useQuoteNaming } from "@/hooks/useSalesSettings";
import { normalizeVoucherSettings } from '../../../shared/voucherPolicy.js';
import { useTicketViewerKey } from '@/hooks/useTicketViewerKey';
import { useTenantBranding } from "@/contexts/TenantBrandingContext";
import { BNMS_TENANT_ID, NMC_REPORT_FEATURE, isNmcReportDestination } from "@/lib/nmcMembershipReport.mjs";
import {
  getCustomObjectIdFromPortalListUrl,
  getCustomObjectPortalRoleAccessId,
  getPortalMenuFallbackFeatureId,
  getPortalMenuLinkType,
  loadViewableCustomObjectPortalDestinations,
  getCustomObjectReportPortalDestinations,
  parseCustomObjectReportDestination,
  customObjectReportDestination,
  PORTAL_MENU_LINK_TYPES,
  validatePortalMenuDestination,
  isRetiredDestination,
  RETIRED_DESTINATION_ERROR,
} from "@/lib/portalMenuLinks";
import { usePackageAccess } from "@/hooks/usePackageAccess";
import { groupPortalPages, isOutsidePlan } from "@/lib/portalMenuPlan";

// Build grouped role access options by module for better organization (sorted alphabetically)
const staticRoleAccessOptions = (() => {
  const groups = [];
  const allKeys = new Set();
  for (const module of ROLE_ACCESS_MAP) {
    const items = [];
    items.push({ value: module.id, label: module.label, type: 'module' });
    allKeys.add(module.id);
    for (const page of module.pages) {
      items.push({ value: page.id, label: page.label, type: 'page' });
      allKeys.add(page.id);
      if (page.features) {
        for (const feature of page.features) {
          items.push({ value: feature.id, label: feature.label, type: 'feature', parentPage: page.label });
          allKeys.add(feature.id);
        }
      }
    }
    groups.push({ module: module.label, icon: module.icon, items });
  }
  groups.sort((a, b) => a.module.localeCompare(b.module));
  return { groups, allKeys };
})();

const availableIcons = {
  Menu, Calendar, CreditCard, Ticket, Wallet, ShoppingCart, History, Sparkles, FileText, Briefcase, Settings, 
  BookOpen, Building, HelpCircle, Users, Shield, BarChart3, FileEdit, AtSign, FolderTree, Trophy, MousePointer2, Mail, Download,
  Newspaper, PenLine, Home, Globe, Folder, Image, MessageSquare, Bell, Star, Heart, Eye, Link, ExternalLink, Tag, 
  Award, Bookmark, Clock, Search, Phone, MapPin, Video, Music, Camera, Mic, Headphones, Tv, Radio, Rss, Share2, Gift, 
  Zap, Target, Flag, Layers, Grid, List, Layout, Monitor, Smartphone, Tablet, Laptop, Server, Database, Cloud, Lock, Key,
  UserCheck, UserPlus, UserMinus, Users2, MessageCircle, Send, Inbox, Archive
};

// Pages whose Role Access ID should default to a specific RBAC key when selected.
const PAGE_DEFAULT_FEATURES = {
  AwardApplications: "user.my-award-applications",
  PublicInvoicePoReport: "events.public-invoice-po-report",
  ComplimentaryMembershipReport: "events.event-report",
  NMCMembershipReport: NMC_REPORT_FEATURE,
  EventBudgetReport: "events.event-budget-report",
  OrganisationEngagementReport: "reports.org-engagement",
  OrganisationGroups: "crm.organisation-groups",
  CPDCertificateTemplates: "cpd.certificate-templates",
  BadgeTemplates: "events.badge-templates",
  PrintStations: "events.print-stations",
  CpdPoints: "cpd.member_cpd",
};

// Pages that only work for one chosen record (an article, a job, a board) are
// deliberately absent: a menu link to them would open nothing.
const builtInPages = [
  { value: "NMCMembershipReport", label: "NMC Membership Report" },
  { value: "Articles", label: "Articles" },
  { value: "ArticlesSettings", label: "Articles Settings" },
  { value: "ArticleEditor", label: "Article Editor" },
  { value: "AwardManagement", label: "Award Management" },
  { value: "BadgeManagement", label: "Badge Management" },
  { value: "BadgeTemplates", label: "Badge Templates" },
  { value: "Balances", label: "Balances" },
  { value: "Bookings", label: "Bookings" },
  { value: "booking-agents", label: "Booking Agents" },
  { value: "BorderRadiusSettings", label: "Border Radius Settings" },
  { value: "BriefManagement", label: "Brief Management" },
  { value: "ButtonElements", label: "Button Elements" },
  { value: "ButtonStyleManagement", label: "Button Styles" },
  { value: "BuyProgramTickets", label: "Buy Program Tickets" },
  { value: "CancellationRequests", label: "Cancellation Requests" },
  { value: "CardDeckManagement", label: "Card Deck Management" },
  { value: "CategoryManagement", label: "Category Management" },
  { value: "CommunicationsManagement", label: "Communications Management" },
  { value: "CPDCertificateTemplates", label: "CPD Certificate Templates" },
  { value: "courses", label: "Course Catalogue" },
  { value: "my-learning", label: "My Learning" },
  { value: "learning/overview", label: "Learning Overview" },
  { value: "learning/courses", label: "Learning Courses" },
  { value: "learning/learners", label: "Learning Learners" },
  { value: "learning/settings", label: "Learning Settings" },
  { value: "CustomFieldsAdmin", label: "Custom Fields Admin" },
  { value: "MemberGroupClassificationReport", label: "Group Classification Report" },
  { value: "Dashboard", label: "Dashboard" },
  { value: "DataExport", label: "Data Export" },
  { value: "CustomObjectsAdmin", label: "Data Studio" },
  { value: "DirectDebitAdmin", label: "Direct Debit Console" },
  { value: "DiscountCodeManagement", label: "Discount Code Management" },
  { value: "DynamicDirectoryManagement", label: "Dynamic Directory Management" },
  { value: "EmailTemplateManagement", label: "Email Templates" },
  { value: "EmailPlaceholders", label: "Email Placeholders Reference" },
  { value: "EventCheckIn", label: "Event Check-In Scanner" },
  { value: "EventCheckInDashboard", label: "Event Check-In Dashboard" },
  { value: "EventBudgetReport", label: "Event Budget Report" },
  { value: "EventRegistrationReport", label: "Event Registration Report" },
  { value: "ComplimentaryMembershipReport", label: "Complimentary Membership" },
  { value: "PublicInvoicePoReport", label: "Public Invoice / PO Registrations" },
  { value: "Events", label: "Events" },
  { value: "EventSettings", label: "Event Settings" },
  { value: "FileManagement", label: "File Management" },
  { value: "FloaterManagement", label: "Floater Management" },
  { value: "Forum", label: "Forum" },
  { value: "ForumManagement", label: "Forum Management" },
  { value: "FundraisingManagement", label: "Fundraising Management" },
  { value: "FormBuilder", label: "Form Builder" },
  { value: "FormManagement", label: "Form Management" },
  { value: "FormConversionReport", label: "Form Conversion Report" },
  { value: "FormSettings", label: "Form Settings" },
  { value: "FormSubmissions", label: "Form Submissions" },
  { value: "DueDiligenceDashboard", label: "Due Diligence Dashboard" },
  { value: "DueDiligenceConfig", label: "Due Diligence Configuration" },
  { value: "GroupEmail", label: "Group Email" },
  { value: "GroupEvents", label: "Group Events" },
  { value: "GroupProjects", label: "Group Projects" },
  { value: "GuestWriterManagement", label: "Guest Writer Management" },
  { value: "Help", label: "Help Center" },
  { value: "History", label: "History" },
  { value: "Home", label: "Home" },
  { value: "IEditPageManagement", label: "Page Builder - Pages" },
  { value: "IEditTemplateManagement", label: "Page Builder - Templates" },
  { value: "Inbox", label: "Inbox" },
  { value: "InstalledFonts", label: "Installed Fonts" },
  { value: "JobBoard", label: "Job Board" },
  { value: "JobBoardSettings", label: "Job Board Settings" },
  { value: "JobPostingManagement", label: "Job Posting Management" },
  { value: "MemberDirectory", label: "Member Directory" },
  { value: "MemberDirectorySettings", label: "Member Directory Settings" },
  { value: "MemberGroupAssignmentReport", label: "Member Group Assignment Report" },
  { value: "MemberGroupInviteReport", label: "Member Group Invite Report" },
  { value: "MemberGroups", label: "Member Group Access" },
  { value: "MemberGroupGuestManagement", label: "Member Group Guest Management" },
  { value: "MemberGroupManagement", label: "Member Group Management" },
  { value: "MemberGroupSettings", label: "Member Group Settings" },
  { value: "MemberHandleManagement", label: "Member Handle Management" },
  { value: "MembershipFees", label: "Membership Fees" },
  { value: "MembershipSettings", label: "Membership Settings" },
  { value: "MembershipTierManagement", label: "Membership Tier Management" },
  { value: "MemberRoleAssignment", label: "Member Role Assignment" },
  { value: "MemberRoleReport", label: "Member Role Report" },
  { value: "members", label: "Members (CRM)" },
  { value: "MicrositeManagement", label: "Microsite Management", featureId: "site-builder.micro-sites" },
  { value: "MyBookings", label: "My Bookings" },
  { value: "CpdPoints", route: "cpdpoints", label: "My CPD Points" },
  { value: "MyJobPostings", label: "My Job Postings" },
  { value: "MyOrganisation", label: "My Organisation" },
  { value: "MyTickets", label: "My Tickets" },
  { value: "AwardApplications", label: "My award applications", route: "/award-applications" },
  { value: "NavigationManagement", label: "Navigation Items" },
  { value: "News", label: "News" },
  { value: "ProjectBoards", label: "Project Boards" },
  { value: "NewsEditor", label: "News Editor" },
  { value: "NewsSettings", label: "News Settings" },
  { value: "OrganisationDirectory", label: "Organisation Directory" },
  { value: "OrganisationDirectorySettings", label: "Organisation Directory Settings" },
  { value: "OrganisationEngagementReport", label: "Organisation Engagement Report" },
  { value: "OrganisationGroups", label: "Organisation Groups" },
  { value: "OrganisationPreferences", label: "Organisation Field Permissions" },
  { value: "MemberPreferences", label: "Member Field Permissions" },
  { value: "organisations", label: "Organisations (CRM)" },
  { value: "PageBannerManagement", label: "Page Banners" },
  { value: "PhotoGalleries", label: "Photo Galleries" },
  { value: "GalleryDirectory", label: "Gallery Directory" },
  { value: "PageVisibilitySettings", label: "Page Visibility Settings" },
  { value: "PortalMenuManagement", label: "Portal Menu Management" },
  { value: "PortalNavigationManagement", label: "Portal Navigation Management" },
  { value: "PostJob", label: "Post Job" },
  { value: "PrintStations", label: "Print Stations" },
  { value: "Preferences", label: "User Preferences" },
  { value: "PreferenceSettings", label: "Preference Settings" },
  { value: "about-me", label: "About Me" },
  { value: "PublicAbout", label: "Public - About" },
  { value: "PublicArticles", label: "Public - Articles" },
  { value: "PublicContact", label: "Public - Contact" },
  { value: "PublicEvents", label: "Public - Events" },
  { value: "PublicNews", label: "Public - News" },
  { value: "PublicResources", label: "Public - Resources" },
  { value: "Resources", label: "Resources" },
  { value: "RedirectManagement", label: "Redirect Management" },
  { value: "ResourceManagement", label: "Resource Management" },
  { value: "ResourceSettings", label: "Resource Settings" },
  { value: "RoleAccessConfigManagement", label: "Role Access Config Management" },
  { value: "RoleManagement", label: "Role Management" },
  { value: "SiteMap", label: "Site Map" },
  { value: "Support", label: "Support" },
  { value: "SurveyReports", label: "Survey Reports" },
  { value: "SupportManagement", label: "Support Management" },
  { value: "TagManagement", label: "Tag Management" },
  { value: "Team", label: "Team" },
  { value: "TeamEngagementReport", label: "Team Engagement Report" },
  { value: "TeamInviteSettings", label: "Team Invite Settings" },
  { value: "TeamMemberManagement", label: "Team Member Management" },
  { value: "TeamSettings", label: "Team Settings" },
  { value: "TicketSalesAnalytics", label: "Ticket Sales Analytics" },
  { value: "PendingPurchaseOrdersReport", label: "Pending Purchase Orders" },
  { value: "TourManagement", label: "Tour Management" },
  { value: "TrainingFundManagement", label: "Training Fund Management" },
  { value: "VolunteerBoard", label: "Volunteer Board" },
  { value: "VoucherManagement", label: "Voucher Management" },
  { value: "MonthlyFinanceReport", label: "Monthly Finance Report" },
  { value: "StripePayoutReport", label: "Stripe Payout Reconciliation" },
  { value: "WallOfFameManagement", label: "Wall of Fame" },
  { value: "WorkflowManagement", label: "Workflow Management" },
  { value: "ZoomWebinarProvisioning", label: "Zoom Webinar Management" },
  { value: "SpeakerManagement", label: "Speaker Management" },
  { value: "SponsorManagement", label: "Sponsor Management" }
];

export default function PortalMenuManagementPage() {
  const { guided: guidedWorkspace } = useGuidedWorkspace();
  const navigationScope = usePortalNavigationScope();
  const quoteNaming = useQuoteNaming();
  const viewerKey = useTicketViewerKey(null);
  const { data: voucherSettingsRows = [] } = useQuery({ queryKey: ['voucher-settings', ...viewerKey], queryFn: () => base44.entities.SystemSettings.list() });
  const voucherNames = normalizeVoucherSettings(voucherSettingsRows);
  const voucherDefaultMenuLabel = [...new Set([voucherNames.organization_voucher_display_name, ...(voucherNames.individual_vouchers_enabled ? [voucherNames.member_voucher_display_name] : [])])].join(' / ') + ' management';
  const { isFeatureExcluded, isAccessReady, memberInfo } = useMemberAccess();
  const { branding } = useTenantBranding();
  const isBnmsTenant = branding?.id === BNMS_TENANT_ID && memberInfo?.tenant_id === BNMS_TENANT_ID;
  const [accessChecked, setAccessChecked] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [showDialog, setShowDialog] = useState(false);
  const [expandedItems, setExpandedItems] = useState({});
  const [pageSelectOpen, setPageSelectOpen] = useState(false);
  const [roleAccessOpen, setRoleAccessOpen] = useState(false);
  const { isLocked } = usePackageAccess();

  const queryClient = useQueryClient();

  useEffect(() => {
    if (isAccessReady) {
      if (isFeatureExcluded('system.portal-menu')) {
        window.location.href = createPageUrl('Events');
      } else {
        setAccessChecked(true);
      }
    }
  }, [isFeatureExcluded, isAccessReady]);

  const { data: allMenuItems = [], isLoading } = useQuery({
    queryKey: ['portal-menu', ...(navigationScope || ['unverified'])],
    enabled: !!navigationScope,
    queryFn: () => readNavigationRows(() => base44.entities.PortalMenu.list('display_order')),
    staleTime: Infinity,
    retry: false,
    refetchOnMount: false
  });
  const [orderState, setOrderState] = useState(null);
  const [orderRecovering, setOrderRecovering] = useState(false);
  const [orderError, setOrderError] = useState(false);
  const scopeKey = JSON.stringify(navigationScope);
  const menuQueryKey = ['portal-menu', ...(navigationScope || ['unverified'])];
  const orderQueue = useMemo(() => createPortalMenuOrderQueue({
    write: (id, display_order) => base44.entities.PortalMenu.update(id, { display_order }),
    changed: rows => setOrderState({ scope: scopeKey, rows }),
    persisted: rows => {
      queryClient.setQueryData(['portal-menu', ...(navigationScope || ['unverified'])], rows);
    },
    saved: () => {
      setOrderState(null);
      // Other navigation consumers use this same scoped cache. No blocking reload.
    },
    failed: async () => {
      setOrderRecovering(true);
      toast.error('Some menu positions could not be saved. Reloading the saved order.');
      try {
        await queryClient.invalidateQueries({ queryKey: ['portal-menu', ...(navigationScope || ['unverified'])], exact: true }, { throwOnError: true });
        setOrderState(null);
        setOrderRecovering(false);
      } catch {
        setOrderError(true);
      }
    },
  }), [scopeKey, queryClient]);
  useEffect(() => {
    orderQueue.start();
    setOrderRecovering(false);
    setOrderError(false);
    return () => orderQueue.stop();
  }, [orderQueue]);
  const isOrderSaving = orderState?.scope === scopeKey;
  useEffect(() => {
    if (!isOrderSaving) return;
    const warnBeforeLeaving = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [isOrderSaving]);
  const orderedRows = isOrderSaving ? orderState.rows : allMenuItems;
  const menuItems = useMemo(() => orderedRows.filter(item => isBnmsTenant || !isNmcReportDestination(item)), [orderedRows, isBnmsTenant]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  // Fetch published IEdit pages from CMS
  const { data: ieditPages = [] } = useQuery({
    queryKey: ['iedit-pages-published'],
    queryFn: async () => {
      const pages = await base44.entities.IEditPage.filter({ status: 'published' });
      return pages.map(page => ({ value: page.slug, label: `CMS: ${page.title}` }));
    },
    staleTime: 0,
    refetchOnMount: true,
  });

  // Fetch active dynamic directories
  const { data: dynamicDirectories = [] } = useQuery({
    queryKey: ['dynamic-directories-for-nav'],
    queryFn: async () => {
      try {
        const directories = await base44.entities.DynamicDirectory.list({
          filter: { is_active: true }
        });
        return (directories || []).map(dir => ({
          value: `directory/${dir.slug}`,
          label: `Directory: ${dir.name}`
        }));
      } catch {
        return [];
      }
    },
    staleTime: 60 * 1000,
  });

  // The catalogue endpoint already applies the same per-object view grant used
  // by direct record routes, so only destinations this administrator can open
  // are offered.
  const { data: customObjectDestinations = [] } = useQuery({
    queryKey: ['custom-objects-for-portal-menu'],
    queryFn: () => loadViewableCustomObjectPortalDestinations(),
    staleTime: 60 * 1000,
  });

  const reportDestination = parseCustomObjectReportDestination(editingItem?.url);
  const internalReportKey = getPortalMenuLinkType(editingItem) === PORTAL_MENU_LINK_TYPES.INTERNAL
    ? internalReportDestination(editingItem?.url, window.location.origin) : null;
  const { data: internalReportCatalog = [], isFetching: internalReportsLoading, isError: internalReportsError, refetch: retryInternalReports } = useQuery({
    queryKey: ['internal-reports-catalog', 'portal-menu-management', ...(navigationScope || ['unverified'])],
    enabled: Boolean(accessChecked && navigationScope),
    queryFn: async () => {
      const response = await fetch('/api/internal-reports/catalog', { credentials: 'include', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(data.reports)) {
        throw new Error('Saved internal reports could not be loaded.');
      }
      return data.reports;
    },
    retry: false,
    staleTime: 15_000,
  });
  const reportOptionsQuery = useQuery({
    queryKey: ['portal-menu-report-options', reportDestination?.objectId],
    enabled: showDialog && Boolean(reportDestination),
    queryFn: async () => {
      const settings = await base44.entities.SystemSettings.list();
      const row = settings?.find(item => item.setting_key === `custom_object_reports_${reportDestination.objectId}`);
      if (!row) return [];
      const reports = JSON.parse(row.setting_value)?.reports;
      if (!Array.isArray(reports)) throw new Error('Unable to read saved reports.');
      return reports.filter(report => typeof report.id === 'string' && report.id && report.name && report.config);
    },
    staleTime: 0,
  });

  const { data: roleAccessItems = [] } = useQuery({
    queryKey: ['role-access-items', ...(navigationScope || ['unverified'])],
    enabled: !!navigationScope,
    queryFn: () => readNavigationRows(() => base44.entities.RoleAccessItem.list()),
    retry: false,
    staleTime: Infinity,
  });

  const groupedRoleAccessOptions = useMemo(() => {
    const dynamicItems = roleAccessItems.filter(
      item => item.is_active && !staticRoleAccessOptions.allKeys.has(item.item_key)
        && (isBnmsTenant || !isNmcReportDestination({ value: item.item_key }))
    );
    const dynamicGroups = [];
    if (dynamicItems.length > 0) {
      dynamicGroups.push({
        module: 'Dynamic Directories',
        icon: 'FolderTree',
        items: dynamicItems.map(item => ({
          value: item.item_key,
          label: item.label,
          type: item.item_type || 'page'
        }))
      });
    }
    if (customObjectDestinations.length > 0) {
      dynamicGroups.push({
        module: 'Custom Objects',
        icon: 'Database',
        items: customObjectDestinations.map(item => ({
          value: item.featureId,
          label: item.label,
          type: 'page',
        })),
      });
    }
    const staticGroups = staticRoleAccessOptions.groups.map(group => ({
      ...group,
      items: group.items.filter(item => isBnmsTenant || !isNmcReportDestination(item)),
    }));
    return [...staticGroups, ...dynamicGroups].sort((a, b) => a.module.localeCompare(b.module));
  }, [roleAccessItems, customObjectDestinations, isBnmsTenant]);

  // Combine built-in pages with dynamic CMS, directory and Custom Object pages.
  const availablePages = useMemo(() => {
    return [
      { value: "_none", label: "No Page (Parent Menu)" },
      ...builtInPages.filter(item => isBnmsTenant || !isNmcReportDestination(item)).map(item =>
        item.value === 'VoucherManagement' ? { ...item, label: voucherDefaultMenuLabel } : item),
      ...getSalesPortalPages(quoteNaming),
      ...ieditPages,
      ...dynamicDirectories,
      ...customObjectDestinations,
      ...getCustomObjectReportPortalDestinations(customObjectDestinations),
      ...getInternalReportMenuDestinations(internalReportsError ? [] : internalReportCatalog, window.location.origin),
    ].filter(item => (isBnmsTenant || !isNmcReportDestination(item))
      && !(guidedWorkspace && item.value === 'TourManagement')).sort((a, b) => {
      // Keep "_none" at top
      if (a.value === "_none") return -1;
      if (b.value === "_none") return 1;
      return a.label.localeCompare(b.label);
    });
  }, [ieditPages, dynamicDirectories, customObjectDestinations, internalReportCatalog, internalReportsError, isBnmsTenant, quoteNaming.singular, quoteNaming.plural, quoteNaming.slug, voucherDefaultMenuLabel, guidedWorkspace]);

  const pageGroups = useMemo(
    () => groupPortalPages(availablePages, isLocked, ieditPages),
    [availablePages, isLocked, ieditPages],
  );

  const selectPage = (value) => {
    const page = availablePages.find(option => option.value === value);
    const url = value === "_none" ? "" : (page?.route || value);
    const next = { ...editingItem, url };
    const selectedDestination = customObjectDestinations.find(page => page.value === url);
    if (page?.featureId) {
      next.feature_id = page.featureId;
    } else if (selectedDestination) {
      // This identifier is interpreted against the same
      // custom_object_role_permission view grant as direct access.
      next.feature_id = selectedDestination.featureId;
    } else if (internalReportKey) {
      // Do not carry report-only metadata onto ordinary pages.
      next.feature_id = PAGE_DEFAULT_FEATURES[value] || "";
    }
    // Pre-associate the matching RBAC permission when the page has one.
    else if (
      (value === "CpdPoints"
        || value === "OrganisationEngagementReport"
        || !editingItem.feature_id)
      && PAGE_DEFAULT_FEATURES[value]
    ) {
      next.feature_id = PAGE_DEFAULT_FEATURES[value];
    }
    setEditingItem(next);
  };

  const createMutation = useMutation({
    mutationFn: (data) => base44.entities.PortalMenu.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['portal-menu'] });
      setShowDialog(false);
      setEditingItem(null);
      toast.success('Menu item created');
    }
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }) => base44.entities.PortalMenu.update(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['portal-menu'] });
      setShowDialog(false);
      setEditingItem(null);
      toast.success('Menu item updated');
    }
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => base44.entities.PortalMenu.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['portal-menu'] });
      toast.success('Menu item deleted');
    }
  });

  // Build hierarchy for display
  const buildHierarchy = (section) => {
    const sectionItems = menuItems.filter(item => item.section === section && item.is_active);
    const topLevel = sectionItems
      .filter(item => !item.parent_id)
      .sort((a, b) => a.display_order - b.display_order);
    
    return topLevel.map(parent => ({
      ...parent,
      children: sectionItems
        .filter(child => child.parent_id === parent.id)
        .sort((a, b) => a.display_order - b.display_order)
    }));
  };

  const userMenu = useMemo(() => buildHierarchy('user'), [menuItems]);
  const adminMenu = useMemo(() => buildHierarchy('admin'), [menuItems]);

  const handleCreate = (section, parentId = null) => {
    // Find max display_order among siblings, default to -1 if no siblings
    const siblings = menuItems.filter(i => i.section === section && i.parent_id === (parentId || ""));
    const maxOrder = siblings.length > 0 
      ? Math.max(...siblings.map(s => s.display_order || 0))
      : -1;
    
    setEditingItem({
      title: "",
      url: "",
      link_type: PORTAL_MENU_LINK_TYPES.INTERNAL,
      open_in_new_tab: false,
      icon: "Menu",
      feature_id: "",
      section,
      parent_id: parentId || "",
      display_order: maxOrder + 1,
      is_active: true
    });
    setShowDialog(true);
  };

  const handleEdit = (item) => {
    setEditingItem({
      ...item,
      link_type: getPortalMenuLinkType(item),
      open_in_new_tab: item.open_in_new_tab === true,
    });
    setShowDialog(true);
  };

  const handleSave = () => {
    if (!isBnmsTenant && isNmcReportDestination(editingItem)) {
      toast.error('This report is not available for this workspace');
      return;
    }
    const title = editingItem.title?.trim();
    if (!title) {
      toast.error('Title is required');
      return;
    }

    const linkType = getPortalMenuLinkType(editingItem);
    let url = editingItem.url?.trim() || "";
    if (isRetiredDestination(url)) {
      toast.error(RETIRED_DESTINATION_ERROR);
      return;
    }
    if (linkType === PORTAL_MENU_LINK_TYPES.EXTERNAL) {
      const hasChildren = editingItem.id
        ? menuItems.some(item => item.parent_id === editingItem.id)
        : false;
      const validation = validatePortalMenuDestination(
        { ...editingItem, url, link_type: linkType },
        { hasChildren },
      );
      if (!validation.isValid) {
        toast.error(validation.error);
        return;
      }
      url = validation.url;
    }

    // Use manually selected feature_id if set, otherwise auto-generate
    const customObjectId = linkType === PORTAL_MENU_LINK_TYPES.INTERNAL
      ? getCustomObjectIdFromPortalListUrl(url)
      : null;
    let featureId = internalReportKey ? `internal-report:${internalReportKey}:view`
      : isNmcReportDestination(editingItem) ? NMC_REPORT_FEATURE : customObjectId
      ? getCustomObjectPortalRoleAccessId(customObjectId)
      : editingItem.feature_id;
    if (!featureId) {
      featureId = getPortalMenuFallbackFeatureId({
        ...editingItem,
        title,
        url,
        link_type: linkType,
      });
    }

    const data = {
      title,
      url,
      link_type: linkType,
      open_in_new_tab: linkType === PORTAL_MENU_LINK_TYPES.EXTERNAL
        && editingItem.open_in_new_tab === true,
      icon: editingItem.icon,
      feature_id: featureId,
      section: editingItem.section,
      parent_id: editingItem.parent_id || "",
      display_order: editingItem.display_order,
      is_active: editingItem.is_active
    };

    if (editingItem.id) {
      updateMutation.mutate({ id: editingItem.id, data });
    } else {
      createMutation.mutate(data);
    }
  };

  const handleDelete = (item) => {
    const hasChildren = menuItems.some(i => i.parent_id === item.id);
    if (hasChildren) {
      toast.error('Cannot delete menu item with sub-items');
      return;
    }

    if (confirm(`Delete "${item.title}"?`)) {
      deleteMutation.mutate(item.id);
    }
  };

  const moveItem = (itemId, destination) => {
    if (orderRecovering || createMutation.isPending || updateMutation.isPending || deleteMutation.isPending) return;
    // Hidden rows retain their order and cannot be drag destinations.
    if (!['up', 'down'].includes(destination) && !menuItems.some(row => row.id === destination)) return;
    void queryClient.cancelQueries({ queryKey: menuQueryKey, exact: true });
    orderQueue.move(orderedRows, itemId, destination, menuItems.map(row => row.id));
  };

  const toggleExpand = (itemId) => {
    setExpandedItems(prev => ({ ...prev, [itemId]: !prev[itemId] }));
  };

  const renderMenuItem = (item, section, isChild = false) => {
    const IconComponent = availableIcons[item.icon] || Menu;
    const hasChildren = item.children && item.children.length > 0;
    const isExpanded = expandedItems[item.id];

    return (
      <SortablePortalMenuItem key={item.id} item={item} disabled={orderRecovering} className={isChild ? 'sm:ml-8' : ''}>
        {handle => <>
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 p-2 sm:gap-2 sm:p-3 bg-white border border-slate-200 rounded-lg hover:border-blue-400 transition-colors mb-2">
          {handle}
          {hasChildren && (
            <button
              onClick={() => toggleExpand(item.id)}
              className="p-1 hover:bg-slate-100 rounded"
            >
              {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </button>
          )}
          {!hasChildren && <div className={isChild ? 'hidden sm:block w-6' : 'w-6'} />}

          <IconComponent className="w-4 h-4 max-sm:shrink-0 text-slate-600" />
          
          <div className="flex-1 min-w-0">
            <div className="font-medium text-slate-900 max-sm:break-words">{item.title}</div>
             <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 text-xs text-slate-500">
               <span className="min-w-0 truncate">{item.url || '(parent menu)'}</span>
               {getPortalMenuLinkType(item) !== PORTAL_MENU_LINK_TYPES.EXTERNAL
                 && !ieditPages.some(page => page.value === item.url) && isOutsidePlan(item.url, isLocked) && (
                 <Badge variant="outline" className="shrink-0 text-[10px] px-1.5 py-0 border-amber-300 bg-amber-50 text-amber-800"
                   data-testid={`badge-not-in-plan-${item.id}`}>Not in your plan</Badge>
               )}
               {getPortalMenuLinkType(item) === PORTAL_MENU_LINK_TYPES.EXTERNAL && (
                 <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                   External{item.open_in_new_tab ? ' · new tab' : ''}
                 </Badge>
               )}
             </div>
          </div>

          {hasChildren && (
            <Badge variant="outline" className="text-xs">{item.children.length}</Badge>
          )}

          <div className="flex w-full justify-end items-center gap-1 sm:w-auto">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => moveItem(item.id, 'up')}
              disabled={orderRecovering}
              aria-label={`Move ${item.title} up`}
              className="h-8 w-8 p-0"
            >
              ▲
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => moveItem(item.id, 'down')}
              disabled={orderRecovering}
              aria-label={`Move ${item.title} down`}
              className="h-8 w-8 p-0"
            >
              ▼
            </Button>
            {!isChild && getPortalMenuLinkType(item) !== PORTAL_MENU_LINK_TYPES.EXTERNAL && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => handleCreate(section, item.id)}
                disabled={isOrderSaving || orderRecovering}
                className="h-8 w-8 p-0"
              >
                <Plus className="w-4 h-4" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => handleEdit(item)}
              disabled={isOrderSaving || orderRecovering}
              className="h-8 w-8 p-0"
              aria-label={`Edit ${item.title}`}
            >
              <Pencil className="w-4 h-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => handleDelete(item)}
              disabled={isOrderSaving || orderRecovering}
              className="h-8 w-8 p-0 text-red-600"
            >
              <Trash2 className="w-4 h-4" />
            </Button>
          </div>
        </div>

        {hasChildren && isExpanded && (
          <div className="ml-4 sm:ml-8 space-y-2 mb-2">
            <SortableContext items={item.children.map(child => child.id)} strategy={verticalListSortingStrategy}>
            {item.children.map(child => renderMenuItem(child, section, true))}
            </SortableContext>
          </div>
        )}
        </>}
      </SortablePortalMenuItem>
    );
  };

  if (!accessChecked) {
    return (
      <div className="min-h-screen p-4 md:p-8 flex items-center justify-center">
        <Card>
          <CardContent className="p-8 text-center">
            <p className="text-slate-600">Loading...</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="min-h-screen p-4 md:p-8 flex items-center justify-center">
        <div className="text-center">Loading...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen p-4 md:p-8">
      <div className="max-w-7xl mx-auto">
        <div className="mb-8">
          <h1 className="text-3xl md:text-4xl font-bold text-slate-900 mb-2">
            Portal Menu Management
          </h1>
          <p className="text-slate-600">
            Drag the handles or use the arrows to reorder items within their group.
          </p>
          <p role="status" className="mt-2 text-sm text-slate-500">
            {orderError ? 'The saved order could not be loaded. Reload before making more changes.' : orderRecovering ? 'Reloading saved order…' : isOrderSaving ? 'Saving order… You can keep reordering.' : 'Menu order is saved.'}
          </p>
          {orderError && <Button variant="outline" onClick={() => window.location.reload()}>Reload saved order</Button>}
        </div>

        <DndContext sensors={sensors} collisionDetection={args => {
          const activeItem = menuItems.find(item => item.id === args.active.id);
          return closestCenter({ ...args, droppableContainers: args.droppableContainers.filter(container => {
            const target = menuItems.find(item => item.id === container.id);
            return target && activeItem && target.section === activeItem.section
              && (target.parent_id || '') === (activeItem.parent_id || '');
          }) });
        }}
          onDragEnd={({ active, over }) => { if (over && active.id !== over.id) moveItem(active.id, over.id); }}>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* User Navigation */}
          <Card>
            <CardHeader className="border-b border-slate-200">
              <div className="flex items-center justify-between max-sm:flex-wrap max-sm:gap-3">
                <CardTitle className="flex items-center gap-2">
                  <Users className="w-5 h-5 text-blue-600" />
                  User Navigation
                </CardTitle>
                <Button
                  onClick={() => handleCreate('user')}
                  disabled={isOrderSaving || orderRecovering}
                  size="sm"
                  className="gap-2"
                >
                  <Plus className="w-4 h-4" />
                  Add Item
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-2 sm:p-4">
              {userMenu.length === 0 ? (
                <div className="text-center py-12 text-slate-500">
                  No menu items yet
                </div>
              ) : (
                <div className="space-y-2">
                  <SortableContext items={userMenu.map(item => item.id)} strategy={verticalListSortingStrategy}>
                  {userMenu.map(item => renderMenuItem(item, 'user'))}
                  </SortableContext>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Admin Navigation */}
          <Card>
            <CardHeader className="border-b border-slate-200">
              <div className="flex items-center justify-between max-sm:flex-wrap max-sm:gap-3">
                <CardTitle className="flex items-center gap-2">
                  <Shield className="w-5 h-5 text-warning" />
                  Admin Navigation
                </CardTitle>
                <Button
                  onClick={() => handleCreate('admin')}
                  disabled={isOrderSaving || orderRecovering}
                  size="sm"
                  className="gap-2"
                >
                  <Plus className="w-4 h-4" />
                  Add Item
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-2 sm:p-4">
              {adminMenu.length === 0 ? (
                <div className="text-center py-12 text-slate-500">
                  No menu items yet
                </div>
              ) : (
                <div className="space-y-2">
                  <SortableContext items={adminMenu.map(item => item.id)} strategy={verticalListSortingStrategy}>
                  {adminMenu.map(item => renderMenuItem(item, 'admin'))}
                  </SortableContext>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
        </DndContext>

        {/* Edit/Create Dialog */}
        <Dialog open={showDialog} onOpenChange={setShowDialog}>
          <DialogContent className="max-w-lg grid-cols-1 max-h-[90dvh] overflow-y-auto max-sm:w-[calc(100%-2rem)] max-sm:rounded-lg">
            <DialogHeader>
              <DialogTitle>
                {editingItem?.id ? 'Edit Menu Item' : 'Create Menu Item'}
              </DialogTitle>
            </DialogHeader>

            {editingItem && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label>Title *</Label>
                  <Input
                    value={editingItem.title}
                    onChange={(e) => setEditingItem({ ...editingItem, title: e.target.value })}
                    placeholder="e.g., Browse Events"
                  />
                </div>

                <div className="space-y-2">
                  <Label>Destination type *</Label>
                  <Select
                    value={getPortalMenuLinkType(editingItem)}
                    onValueChange={(value) => setEditingItem({
                      ...editingItem,
                      link_type: value,
                      url: "",
                      open_in_new_tab: false,
                      ...(internalReportKey ? { feature_id: "" } : {}),
                    })}
                  >
                    <SelectTrigger data-testid="select-portal-link-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={PORTAL_MENU_LINK_TYPES.INTERNAL}>Internal portal page</SelectItem>
                      <SelectItem value={PORTAL_MENU_LINK_TYPES.EXTERNAL}>External website</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {getPortalMenuLinkType(editingItem) === PORTAL_MENU_LINK_TYPES.INTERNAL ? (
                  <div className="space-y-2">
                    <Label>Page</Label>
                    {(() => {
                      const current = reportDestination
                        ? customObjectReportDestination(reportDestination.objectId)
                        : editingItem.url || "_none";
                      const selected = availablePages.find(page => (page.route || page.value) === current);
                      const locked = current !== "_none" && !ieditPages.includes(selected) && isOutsidePlan(current, isLocked);
                      return (
                        // modal, so the list still scrolls with the mouse wheel inside the dialog
                        <Popover modal open={pageSelectOpen} onOpenChange={setPageSelectOpen}>
                          <PopoverTrigger asChild>
                            <Button variant="outline" role="combobox" aria-expanded={pageSelectOpen}
                              className="w-full justify-between font-normal" data-testid="button-portal-page-select">
                              <span className="truncate">
                                {selected?.label || (internalReportKey ? "Saved internal report unavailable" : current)}
                                {locked && " (not in your plan)"}
                              </span>
                              <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                            <Command>
                              <CommandInput placeholder="Search pages..." data-testid="input-portal-page-search" />
                              <CommandList className="max-h-[min(300px,35dvh)]">
                                <CommandEmpty>No page found.</CommandEmpty>
                                {pageGroups.map(group => (
                                  <CommandGroup key={group.label} heading={group.label}>
                                    {group.pages.map(page => (
                                      <CommandItem key={page.value} value={`${page.label} ${page.value} ${group.label}`}
                                        onSelect={() => { selectPage(page.value); setPageSelectOpen(false); }}
                                        data-testid={`option-portal-page-${page.value}`}>
                                        <Check className={cn("mr-2 h-4 w-4 shrink-0", selected === page ? "opacity-100" : "opacity-0")} />
                                        <div className="flex min-w-0 flex-col break-words">
                                          <span>{page.label}</span>
                                          {page.value !== "_none" && (
                                            <span className="text-xs text-muted-foreground">/{page.value.replace(/^\/+/, "")}</span>
                                          )}
                                        </div>
                                      </CommandItem>
                                    ))}
                                  </CommandGroup>
                                ))}
                              </CommandList>
                            </Command>
                          </PopoverContent>
                        </Popover>
                      );
                    })()}
                    <p className="text-xs text-slate-500">Leave empty if this is a parent menu with sub-items</p>
                    {internalReportsLoading && <p role="status" className="text-xs text-slate-500">Loading saved internal reports…</p>}
                    {internalReportsError && <p role="alert" className="text-xs text-red-600">
                      Could not load internal reports. Other destinations remain available.{" "}
                      <button type="button" onClick={() => retryInternalReports()}>Retry</button>
                    </p>}
                    {!internalReportsLoading && !internalReportsError && internalReportCatalog.length === 0 && <p className="text-xs text-slate-500">
                      To add a read-only report, create its internal link in the object's Reports tab first.
                    </p>}
                    {internalReportKey && !availablePages.some(page => page.value === editingItem.url) && <p role="alert" className="text-xs text-amber-700">
                      This saved internal report is unavailable. It will remain hidden from users without report access.
                    </p>}
                    {reportDestination && (
                      <div className="space-y-2 pt-2">
                        <Label>Report</Label>
                        <Select
                          value={reportDestination.reportId || '_all'}
                          onValueChange={value => setEditingItem({
                            ...editingItem,
                            url: customObjectReportDestination(reportDestination.objectId, value === '_all' ? '' : value),
                            feature_id: 'admin.data-studio',
                          })}
                        >
                          <SelectTrigger><SelectValue placeholder="All reports" /></SelectTrigger>
                          <SelectContent className="max-w-[calc(100vw-2rem)]">
                            <SelectItem value="_all">All reports (Reports tab)</SelectItem>
                            {reportDestination.reportId && !(reportOptionsQuery.data || []).some(report => report.id === reportDestination.reportId) && (
                              <SelectItem value={reportDestination.reportId} disabled>
                                {reportOptionsQuery.isFetching ? 'Loading selected report…' : 'Saved report unavailable'}
                              </SelectItem>
                            )}
                            {(reportOptionsQuery.data || []).map(report => (
                              <SelectItem key={report.id} value={report.id}>{report.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {reportOptionsQuery.isFetching && <p className="text-xs text-slate-500">Loading saved reports…</p>}
                        {reportOptionsQuery.isError && <p role="alert" className="text-xs text-red-600">
                          Could not load reports. <button type="button" onClick={() => reportOptionsQuery.refetch()}>Retry</button>
                        </p>}
                        {reportOptionsQuery.isSuccess && reportOptionsQuery.data.length === 0 && (
                          <p className="text-xs text-slate-500">Save a named report in this object's Reports tab to link to it directly.</p>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor="portal-menu-external-url">External URL *</Label>
                      <Input
                        id="portal-menu-external-url"
                        type="url"
                        value={editingItem.url || ""}
                        onChange={(e) => setEditingItem({ ...editingItem, url: e.target.value })}
                        placeholder="https://www.example.com"
                        data-testid="input-portal-external-url"
                      />
                      <p className="text-xs text-slate-500">
                        Enter the complete address starting with http:// or https://.
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 p-3">
                      <div>
                        <Label htmlFor="portal-menu-new-tab">Open in a new tab</Label>
                        <p className="text-xs text-slate-500">Keeps the member portal open in the current tab.</p>
                      </div>
                      <Switch
                        id="portal-menu-new-tab"
                        checked={editingItem.open_in_new_tab === true}
                        onCheckedChange={(checked) => setEditingItem({
                          ...editingItem,
                          open_in_new_tab: checked,
                        })}
                        data-testid="switch-portal-external-new-tab"
                      />
                    </div>
                  </>
                )}

                <div className="space-y-2">
                  <Label>Icon *</Label>
                  <Select
                    value={editingItem.icon}
                    onValueChange={(value) => setEditingItem({ ...editingItem, icon: value })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.keys(availableIcons).map(iconName => {
                        const IconComp = availableIcons[iconName];
                        return (
                          <SelectItem key={iconName} value={iconName}>
                            <div className="flex items-center gap-2">
                              <IconComp className="w-4 h-4" />
                              {iconName}
                            </div>
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                </div>

                {internalReportKey ? <div className="space-y-2">
                  <Label>Report access</Label>
                  <p className="text-sm text-slate-600">Controlled by this report's View permission under Saved report access in Role Management. Data Studio access is not required. CSV downloads use the report's separate Download CSV permission.</p>
                </div> : <div className="space-y-2">
                  <Label>Role Access ID (for permissions)</Label>
                  <Popover modal open={roleAccessOpen} onOpenChange={setRoleAccessOpen}>
                    <PopoverTrigger asChild>
                      <Button
                        variant="outline"
                        role="combobox"
                        aria-expanded={roleAccessOpen}
                        className="w-full justify-between font-normal"
                        data-testid="button-role-access-select"
                      >
                        {editingItem.feature_id ? (
                          <span className="truncate">{editingItem.feature_id}</span>
                        ) : (
                          <span className="text-muted-foreground">(Auto-generate from page)</span>
                        )}
                        <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-[400px] max-w-[calc(100vw-2rem)] p-0" align="start" collisionPadding={16}>
                      <Command shouldFilter={true}>
                        <CommandInput 
                          placeholder="Search permissions..." 
                          data-testid="input-role-access-search"
                        />
                        <ScrollArea className="h-[min(300px,35dvh)]">
                          <CommandList className="max-h-none">
                            <CommandEmpty>No permission found.</CommandEmpty>
                            <CommandGroup>
                              <CommandItem
                                value="_auto"
                                onSelect={() => {
                                  setEditingItem({ ...editingItem, feature_id: "" });
                                  setRoleAccessOpen(false);
                                }}
                                data-testid="option-role-access-auto"
                              >
                                <Check className={cn("mr-2 h-4 w-4", !editingItem.feature_id ? "opacity-100" : "opacity-0")} />
                                <span className="text-muted-foreground italic">(Auto-generate from page)</span>
                              </CommandItem>
                            </CommandGroup>
                            {groupedRoleAccessOptions.map((group) => (
                              <CommandGroup key={group.module} heading={group.module}>
                                {group.items.map((item) => (
                                  <CommandItem
                                    key={item.value}
                                    value={`${group.module} ${item.label} ${item.value}`}
                                    onSelect={() => {
                                      setEditingItem({ ...editingItem, feature_id: item.value });
                                      setRoleAccessOpen(false);
                                    }}
                                    data-testid={`option-role-access-${item.value}`}
                                  >
                                    <Check className={cn("mr-2 h-4 w-4", editingItem.feature_id === item.value ? "opacity-100" : "opacity-0")} />
                                    <div className="flex items-center gap-2">
                                      {item.type === 'module' && (
                                        <Badge variant="outline" className="text-xs px-1.5 py-0 bg-blue-50 text-blue-700 border-blue-200">Module</Badge>
                                      )}
                                      {item.type === 'page' && (
                                        <Badge variant="outline" className="text-xs px-1.5 py-0 bg-green-50 text-green-700 border-green-200">Page</Badge>
                                      )}
                                      {item.type === 'feature' && (
                                        <Badge variant="outline" className="text-xs px-1.5 py-0 bg-warning/10 text-warning border-warning/30">Feature</Badge>
                                      )}
                                      <span>{item.label}</span>
                                    </div>
                                  </CommandItem>
                                ))}
                              </CommandGroup>
                            ))}
                          </CommandList>
                        </ScrollArea>
                      </Command>
                    </PopoverContent>
                  </Popover>
                  <p className="text-xs text-slate-500">
                    Select a Role Access ID to link this menu item to the permissions system. 
                    When blocked in Role Management, this item will be hidden.
                    {editingItem.feature_id && (
                      <span className="block mt-1 font-medium text-blue-600 break-all">
                        Current: {editingItem.feature_id}
                      </span>
                    )}
                  </p>
                </div>}

                <div className="flex items-center gap-2">
                  <Switch
                    checked={editingItem.is_active}
                    onCheckedChange={(checked) => setEditingItem({ ...editingItem, is_active: checked })}
                  />
                  <Label>Active</Label>
                </div>
              </div>
            )}

            <DialogFooter className="gap-2 sm:gap-0">
              <Button variant="outline" onClick={() => setShowDialog(false)}>
                Cancel
              </Button>
              <Button
                onClick={handleSave}
                disabled={createMutation.isPending || updateMutation.isPending}
                className="bg-blue-600 hover:bg-blue-700"
              >
                {editingItem?.id ? 'Update' : 'Create'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
import { platformDomain } from "@shared/platformHost.js";
import { refreshRoleSettingsQueries, subscribeRoleSettingsCopy } from "@/lib/roleSettingsCopy";
import { usePackageAccess } from "@/hooks/usePackageAccess";
import { canAccessReportAwareMenuItem } from "@/lib/internalReportNavigation";
import { MainLandmarkContext } from "@/contexts/MainLandmarkContext";
import PopupRuntime from "@/components/popups/PopupRuntime";
import { popupPortalTargetForPath } from "@shared/popupPortalTargets.js";

import React, { useEffect, useLayoutEffect, useState, useRef, useMemo } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { createPageUrl } from "@/utils";
import { Calendar, User, CreditCard, LogOut, Ticket, Wallet, Shield, Users, Settings, Sparkles, ShoppingCart, History, BarChart3, Briefcase, FileEdit, Image, FileText, AtSign, FolderTree, Square, Trophy, BookOpen, Mail, MousePointer2, Building, Download, Upload, HelpCircle, Menu, ChevronRight, ChevronLeft, Video, Bell, Newspaper, PenLine, Home, Globe, Folder, MessageSquare, Star, Heart, Eye, Link as LinkIcon, ExternalLink, Tag, Award, Bookmark, Clock, Search, Phone, MapPin, Music, Camera, Mic, Headphones, Tv, Radio, Rss, Share2, Gift, Zap, Target, Flag, Layers, Grid, List, Layout as LayoutIcon, Monitor, Smartphone, Tablet, Laptop, Server, Database, Cloud, Lock, Key, UserCheck, UserPlus, UserMinus, Users2, MessageCircle, Send, Inbox, Archive, Navigation, UserCog, Activity, XCircle, Handshake, Accessibility, QrCode, Printer, GraduationCap, Rocket } from "lucide-react";
import { useLayoutContext } from "@/contexts/LayoutContext";
import { useTenantAiAssistant } from "@/hooks/useTenantAiAssistant";
import { resolveMemberAiLauncherStyle } from "@shared/memberAiLauncherColors.js";
import { createViewerRequestLease } from "@/lib/canvasViewerValues";
import { getSalesPortalPermission, decorateSalesMenu } from "@/lib/salesNavigation";
import { isNavV2, navModeForPath, subheadingFor } from "@/lib/portalNav";
import { PortalNavFinder, PortalNavModeSwitch } from "@/components/navigation/PortalNavTools";
import { useSalesSettings } from "@/hooks/useSalesSettings";
import { resolveQuoteNaming } from "@shared/salesNaming.js";
import {
  acquireViewerSessionRequest,
  getViewerSessionScope,
  invalidateViewerSessionRequest,
  useViewerSessionPreload,
} from "@/lib/viewerSessionPreload";
import {
  resolveRoutineSessionRole,
  recoverViewerSession,
  viewerSessionCanRecover,
  mayStartViewerSessionRecovery,
  VIEWER_SESSION_RETENTION_MS,
  VIEWER_SESSION_RECOVERY_COOLDOWN_MS,
} from "@/lib/viewerSessionLifecycle";
import {
  installViewerProtectedWorkGate,
  invalidateViewerProtectedWork,
  setViewerProtectedWorkPaused,
  fetchViewerSessionRole,
  viewerSessionFailureRetainsWorkPause,
} from "@/lib/viewerProtectedWorkGate";
import { useArticleUrl } from "@/contexts/ArticleUrlContext";
import { useMemberTerminology } from "@/contexts/MemberTerminologyContext";
import { BUILTIN_MEMBER_ALIASES } from "@shared/memberAliases.js";
import { useTenantBranding } from "@/contexts/TenantBrandingContext";
import { isResourceExcluded as isResourceExcludedWithOverlay, buildOverlayHierarchy, setDbRoleAccessOverlay } from "@/lib/roleVisibility";
import { migrateLegacyFeatureId } from "@/lib/roleAccessMap";
import { buildPortalNavBackgroundStyle } from "@/lib/canvasBackground";
import { SALES_DESTINATIONS } from "@/lib/salesNavigation";
import { BNMS_TENANT_ID, NMC_REPORT_FEATURE, isNmcReportDestination } from "@/lib/nmcMembershipReport.mjs";
import { InstalledFontsLoader } from "@/lib/installedFonts";
import PortalNavLink from "@/components/navigation/PortalNavLink";
import {
  getCustomObjectIdFromPortalListUrl,
  getCustomObjectIdFromPortalPath,
  getCustomObjectIdFromPortalRoleAccessId,
  getCustomObjectPortalRoleAccessId,
  getPortalMenuFallbackFeatureId,
  isPortalMenuDestinationActive,
  loadViewableCustomObjectPortalDestinations,
  resolvePortalMenuDestination,
} from "@/lib/portalMenuLinks";
import { publicClient } from "@/api/publicClient";
import { eventMessagingApi } from "@/lib/eventMessaging";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubItem,
  SidebarMenuSubButton,
  SidebarHeader,
  SidebarFooter,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import RoleBadge from "@/components/RoleBadge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetClose } from "@/components/ui/sheet";
import { ScrollArea } from "@/components/ui/scroll-area";
import PublicLayout from "@/components/layouts/PublicLayout";
import BarePublicLayout from "@/components/layouts/BarePublicLayout";
import { FooterBillingNotice } from "@/components/PackageScreenGate";
import PortalReadiness from "@/components/layouts/PortalReadiness";
import FloaterDisplay from "@/components/floaters/FloaterDisplay";
import NewsTickerBar from "@/components/news/NewsTickerBar";
import PortalHeroBanner from "@/components/banners/PortalHeroBanner";
import PageBannerDisplay from "@/components/banners/PageBannerDisplay";
import NextEventCountdown from "@/components/navigation/NextEventCountdown";
import NavigationRoleState from "@/components/navigation/NavigationRoleState";
import SubmissionStatsBar from "@/components/navigation/SubmissionStatsBar";
import { BannerProvider } from "@/contexts/BannerContext";
import { usePendingPurchaseOrders } from "@/hooks/usePendingPurchaseOrders";
import { useInboxUnreadSummary } from "@/hooks/useInbox";
import { SiGoogle } from "react-icons/si";
import BookmarkDrawer from "@/components/bookmarks/BookmarkDrawer";
import InboxUnreadPopup from "@/components/inbox/InboxUnreadPopup";
import { useInboxAlertPreferences } from "@/hooks/useInboxAlertPreferences";
import MemberAiAssistant from "@/components/ai/MemberAiAssistant";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import dougalAvatar from "/dougal-avatar.webp";

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { base44 } from "@/api/base44Client";
import { useSessionMemberRole } from "@/hooks/useSessionMemberRole";
import { returnToAdmin } from "@/lib/endMasquerade";
import { useGettingStarted } from "@/hooks/useGettingStarted";
import GettingStartedPanel from "@/components/getting-started/GettingStartedPanel";
import StandardTour from "@/components/tour/StandardTour";
import { useGuidedWorkspace } from "@/hooks/useGuidedWorkspace";
import ShowMeAroundButton from "@/components/tour/ShowMeAroundButton";
import SetupProgressBanner from "@/components/getting-started/SetupProgressBanner";
import { usePortalNavigation } from "@/hooks/usePortalNavigation";
import {
  createSessionRoleKey,
  normalizeSessionRoleSnapshot,
  stripTrustedMemberProjections,
} from "@/lib/memberSessionRole";




const navigationItems = [
  {
    title: "Sales",
    icon: Handshake,
    featureId: "sales.view",
    subItems: SALES_DESTINATIONS.map(({ label, path, permissionId }) => ({
      title: label,
      url: path,
      featureId: permissionId,
    })),
  },
  {
    title: "Buy Tickets",
    url: createPageUrl("BuyProgramTickets"),
    icon: ShoppingCart,
    featureId: "page_BuyProgramTickets"
  },
  {
    title: "Browse Events",
    url: createPageUrl("Events"),
    icon: Calendar,
    featureId: "page_Events"
  },
  {
    title: "Bookings",
    url: createPageUrl("Bookings"),
    icon: CreditCard,
    featureId: "page_Bookings"
  },
  {
    title: "My Tickets",
    url: createPageUrl("MyTickets"),
    icon: Ticket,
    featureId: "page_MyTickets"
  },
  {
    title: "My Waiting Lists",
    url: "/waitingList",
    icon: Clock,
    featureId: "page_MyTickets"
  },
  {
    title: "Balances",
    url: createPageUrl("Balances"),
    icon: Wallet,
    featureId: "page_Balances"
  },
  {
    title: "History",
    url: createPageUrl("History"),
    icon: History,
    featureId: "page_History"
  },
  {
    title: "My CPD points",
    url: "/cpdpoints",
    icon: Trophy,
    featureId: "cpd.member_cpd"
  },
  {
    title: "Course Catalogue",
    url: "/courses",
    icon: GraduationCap,
    featureId: "learning.catalogue"
  },
  {
    title: "My Learning",
    url: "/my-learning",
    icon: BookOpen,
    featureId: "learning.my-learning"
  },
  {
    title: "CPD Certificate Templates",
    url: createPageUrl("CPDCertificateTemplates"),
    icon: FileText,
    featureId: "cpd.certificate-templates"
  },
  {
    title: "Team",
    url: createPageUrl("Team"),
    icon: Users,
    featureId: "page_Team"
  },
  {
    title: "Member Directory",
    url: createPageUrl("MemberDirectory"),
    icon: BookOpen,
    featureId: "page_MemberDirectory"
  },
  {
    title: "Organisation Directory",
    url: createPageUrl("OrganisationDirectory"),
    icon: Building,
    featureId: "page_OrganisationDirectory"
  },
  {
    title: "Resources",
    url: createPageUrl("Resources"),
    icon: Sparkles,
    featureId: "page_Resources"
  },
  {
    title: "Articles",
    url: createPageUrl("Articles"),
    icon: FileText,
    featureId: "page_Articles",
    isDynamicArticles: true
  },
  {
    title: "News",
    url: createPageUrl("News"),
    icon: FileText,
    featureId: "page_user_News"
  },
  {
    title: "My Job Postings",
    url: createPageUrl("MyJobPostings"),
    icon: Briefcase,
    featureId: "page_MyJobPostings"
  },
  {
    title: "Volunteer Board",
    url: createPageUrl("VolunteerBoard"),
    icon: UserPlus,
    featureId: "jobs.volunteer-board"
  },
  {
    title: "Forum",
    url: createPageUrl("Forum"),
    icon: MessageSquare,
    featureId: "page_Forum"
  },
  {
    title: "Inbox",
    url: createPageUrl("Inbox"),
    icon: Inbox,
    featureId: "communication.inbox"
  },
  {
    title: "About Me",
    url: "/about-me",
    icon: Settings,
    featureId: "user.about-me"
  },
  {
    title: "Support",
    url: createPageUrl("Support"),
    icon: HelpCircle,
    featureId: "page_Support"
  },
  {
    title: "Help Center",
    url: createPageUrl("Help"),
    icon: BookOpen,
    featureId: "page_Help"
  },
  ];


const adminNavigationItems = [
  {
    title: "Learning",
    icon: GraduationCap,
    featureId: "learning",
    subItems: [
      {
        title: "Overview",
        url: "/learning/overview",
        featureId: "learning.overview"
      },
      {
        title: "Courses",
        url: "/learning/courses",
        featureId: "learning.courses"
      },
      {
        title: "Learners",
        url: "/learning/learners",
        featureId: "learning.learners"
      },
      {
        title: "Settings",
        url: "/learning/settings",
        featureId: "learning.settings"
      }
    ]
  },
  {
    title: "News",
    icon: FileText,
    featureId: "page_NewsAdmin",
    subItems: [
      {
        title: "Settings",
        url: createPageUrl("NewsSettings"),
        featureId: "page_NewsSettings"
      }
    ]
  },
  {
    title: "Articles",
    icon: FileText,
    featureId: "page_ArticlesAdmin",
    isDynamicArticleSection: true,
    subItems: [
      {
        title: "Settings",
        url: createPageUrl("ArticlesSettings"),
        featureId: "page_ArticlesSettings"
      }
    ]
  },
  {
    title: "Article Briefs",
    icon: FileText,
    featureId: "content.briefs",
    subItems: [
      {
        title: "Manage Briefs",
        url: createPageUrl("BriefManagement"),
        featureId: "page_BriefManagement"
      },
      {
        title: "Brief Settings",
        url: createPageUrl("BriefSettings"),
        featureId: "page_BriefSettings"
      }
    ]
  },
  {
    title: "Photo Galleries",
    icon: Image,
    featureId: "content.gallery",
    subItems: [
      {
        title: "Manage Galleries",
        url: createPageUrl("PhotoGalleries"),
        featureId: "page_PhotoGalleries"
      }
    ]
  },
  {
    title: "Role Management",
    icon: Shield,
    featureId: "page_RoleManagement",
    subItems: [
      {
        title: "Manage Roles",
        url: createPageUrl("RoleManagement"),
        featureId: "page_RoleManagement"
      },
      {
        title: "Access Configuration",
        url: createPageUrl("RoleAccessConfigManagement"),
        featureId: "page_RoleAccessConfigManagement"
      }
    ]
  },
  {
    title: "Organisation Preferences",
    url: createPageUrl("OrganisationPreferences"),
    icon: Building,
    featureId: "page_admin_OrganisationPreferences"
  },
  {
    title: "Data Studio",
    icon: Database,
    featureId: "admin.data-studio",
    subItems: [
      {
        title: "Custom Objects",
        url: createPageUrl("CustomObjectsAdmin"),
        featureId: "admin.data-studio"
      }
    ]
  },
  {
    title: "Member Preferences",
    url: createPageUrl("MemberPreferences"),
    icon: UserCog,
    featureId: "page_admin_MemberPreferences"
  },
  {
    title: "Assign Member Roles",
    url: createPageUrl("MemberRoleAssignment"),
    icon: Users,
    featureId: "page_MemberRoleAssignment"
  },
  {
    title: "Team Members",
    url: createPageUrl("TeamMemberManagement"),
    icon: Users,
    featureId: "page_TeamMemberManagement"
  },
  {
    title: "Member Handle Management",
    url: createPageUrl("MemberHandleManagement"),
    icon: AtSign,
    featureId: "page_MemberHandleManagement"
  },
  {
    title: "Member Directory Settings",
    url: createPageUrl("MemberDirectorySettings"),
    icon: Users,
    featureId: "page_MemberDirectorySettings"
  },
  {
    title: "Member Group Settings",
    url: createPageUrl("MemberGroupSettings"),
    icon: Users,
    featureId: "membership.member-group-settings"
  },
  {
    title: "Member Group Invite Report",
    url: createPageUrl("MemberGroupInviteReport"),
    icon: Mail,
    featureId: "membership.member-groups-invite-report"
  },
  {
    title: "Group Classification Report",
    url: createPageUrl("MemberGroupClassificationReport"),
    icon: FileText,
    featureId: "membership.member-group-classification-report"
  },
  {
    title: "Discount Codes",
    url: createPageUrl("DiscountCodeManagement"),
    icon: Ticket,
    featureId: "page_DiscountCodeManagement"
  },
  {
    title: "Event Settings",
    url: createPageUrl("EventSettings"),
    icon: Settings,
    featureId: "page_EventSettings"
  },
  {
    title: "Event Funnels",
    url: createPageUrl("EventFunnels"),
    icon: Ticket,
    featureId: "events.browse-events.create"
  },
  {
    title: "Sponsor Management",
    url: createPageUrl("SponsorManagement"),
    icon: Handshake,
    featureId: "page_SponsorManagement"
  },
  {
    title: "Cancellation Requests",
    url: createPageUrl("CancellationRequests"),
    icon: XCircle,
    featureId: "page_CancellationRequests"
  },
  {
    title: "Ticket Sales Analytics",
    url: createPageUrl("TicketSalesAnalytics"),
    icon: BarChart3,
    featureId: "page_TicketSalesAnalytics"
  },
  {
    title: "Pending Purchase Orders",
    url: createPageUrl("PendingPurchaseOrdersReport"),
    icon: FileText,
    featureId: "page_PendingPurchaseOrdersReport"
  },
  {
    title: "Monthly Finance Report",
    url: createPageUrl("MonthlyFinanceReport"),
    icon: FileText,
    featureId: "page_MonthlyFinanceReport"
  },
  {
    title: "Individual Membership Payment Report",
    url: createPageUrl("MembershipPaymentReport"),
    icon: CreditCard,
    featureId: "page_MembershipPaymentReport"
  },
  {
    title: "Stripe Payout Reconciliation",
    url: createPageUrl("StripePayoutReport"),
    icon: CreditCard,
    featureId: "commerce.stripe-payout-report"
  },
  {
    title: "NMC Membership Report",
    url: createPageUrl("NMCMembershipReport"),
    icon: BookOpen,
    featureId: NMC_REPORT_FEATURE
  },
  {
    title: "Registration Report",
    url: createPageUrl("EventRegistrationReport"),
    icon: FileText,
    featureId: "page_EventRegistrationReport"
  },
  {
    title: "Public Invoice / PO Registrations",
    url: createPageUrl("PublicInvoicePoReport"),
    icon: FileText,
    featureId: "events.public-invoice-po-report"
  },
  {
    title: "Complimentary Membership",
    url: createPageUrl("ComplimentaryMembershipReport"),
    icon: Gift,
    featureId: "page_ComplimentaryMembershipReport"
  },
  {
    title: "Event Budget Report",
    url: createPageUrl("EventBudgetReport"),
    icon: FileText,
    featureId: "page_EventBudgetReport"
  },
  {
    title: "Survey Reports",
    url: createPageUrl("SurveyReports"),
    icon: FileText,
    featureId: "forms.survey-reports"
  },
  {
    title: "Event Check-In",
    url: createPageUrl("EventCheckInDashboard"),
    icon: QrCode,
    featureId: "page_EventCheckInDashboard"
  },
  {
    title: "Events Messaging",
    url: createPageUrl("EventsMessaging"),
    icon: MessageCircle,
    featureId: "page_EventCheckInDashboard"
  },
  {
    title: "Badge Templates",
    url: createPageUrl("BadgeTemplates"),
    icon: QrCode,
    featureId: "events.badge-templates"
  },
  {
    title: "Print Stations",
    url: createPageUrl("PrintStations"),
    icon: Printer,
    featureId: "events.print-stations"
  },
  {
    title: "AI Report Generator",
    url: createPageUrl("AIReports"),
    icon: Sparkles,
    featureId: "page_AIReports"
  },
  {
    title: "Accessibility Audits",
    url: createPageUrl("AccessibilityAudits"),
    icon: Accessibility,
    featureId: "page_AccessibilityAudits"
  },
  {
    title: "Engagement Report",
    url: createPageUrl("OrganisationEngagementReport"),
    icon: Activity,
    featureId: "reports.org-engagement"
  },
  {
    title: "Membership Tiers",
    url: createPageUrl("MembershipTierManagement"),
    icon: Layers,
    featureId: "page_MembershipTierManagement"
  },
  {
    title: "Membership Settings",
    url: createPageUrl("MembershipSettings"),
    icon: Settings,
    featureId: "page_MembershipSettings"
  },
  {
    title: "Award Management",
    url: createPageUrl("AwardManagement"),
    icon: Trophy,
    featureId: "page_AwardManagement"
  },
  {
    title: "Awards & Judging",
    url: "/awards",
    icon: Trophy,
    featureId: "awards.management"
  },
  {
    title: "Badge Management",
    url: createPageUrl("BadgeManagement"),
    icon: Award,
    featureId: "admin.badges"
  },
  {
    title: "Category Management",
    url: createPageUrl("CategoryManagement"),
    icon: FolderTree,
    featureId: "page_CategoryManagement"
  },
  {
    title: "Category Setup",
    url: createPageUrl("ResourceSettings"),
    icon: FolderTree,
    featureId: "page_ResourceSettings"
  },
  {
    title: "Forum Management",
    url: createPageUrl("ForumManagement"),
    icon: MessageSquare,
    featureId: "page_ForumManagement"
  },
  {
    title: "Resource Management",
    icon: Sparkles,
    featureId: "page_ResourcesAdmin",
    subItems: [
      {
        title: "Resources",
        url: createPageUrl("ResourceManagement"),
        featureId: "page_ResourceManagement"
      },
      {
        title: "Tags",
        url: createPageUrl("TagManagement"),
        featureId: "page_TagManagement"
      },
      {
        title: "Settings",
        url: createPageUrl("ResourceSettings"),
        featureId: "page_ResourceSettings"
      },
      {
        title: "File Repository",
        url: createPageUrl("FileManagement"),
        featureId: "page_FileManagement"
      }
    ]
  },
  {
    title: "Job Board Management",
    icon: Briefcase,
    featureId: "page_JobBoardAdmin",
    subItems: [
      {
        title: "Job Postings",
        url: createPageUrl("JobPostingManagement"),
        featureId: "page_JobPostingManagement"
      },
      {
        title: "Settings",
        url: createPageUrl("JobBoardSettings"),
        featureId: "page_JobBoardSettings"
      }
    ]
  },
  {
    title: "Page Builder",
    icon: FileEdit,
    featureId: "page_PageBuilder",
    subItems: [
      {
        title: "Pages",
        url: createPageUrl("IEditPageManagement"),
        featureId: "page_IEditPageManagement"
      },
      {
        title: "Popups",
        url: createPageUrl("PopupManagement"),
        featureId: "page_PopupManagement"
      },
      {
        title: "Canvas Links Manager",
        url: createPageUrl("CanvasLinksManager"),
        featureId: "page_admin_CanvasLinksManager"
      },
      {
        title: "Element Templates",
        url: createPageUrl("IEditTemplateManagement"),
        featureId: "page_IEditTemplateManagement"
      },
      {
        title: "Page Banners",
        url: createPageUrl("PageBannerManagement"),
        featureId: "page_PageBannerManagement"
      },
      {
        title: "Navigation Items",
        url: createPageUrl("NavigationManagement"),
        featureId: "page_NavigationManagement"
      },
      {
        title: "Microsites",
        url: createPageUrl("MicrositeManagement"),
        featureId: "page_MicrositeManagement"
      },
      {
        title: "Buttons",
        url: createPageUrl("ButtonElements"),
        featureId: "page_ButtonElements"
      },
      {
        title: "Button Styles",
        url: createPageUrl("ButtonStyleManagement"),
        featureId: "page_ButtonStyleManagement"
      },
      {
        title: "Wall of Fame",
        url: createPageUrl("WallOfFameManagement"),
        featureId: "page_WallOfFameManagement"
      },
      {
        title: "Installed Fonts",
        url: createPageUrl("InstalledFonts"),
        featureId: "page_InstalledFonts"
      },
      {
        title: "Page Visibility",
        url: createPageUrl("PageVisibilitySettings"),
        featureId: "page_PageVisibilitySettings"
      }
    ]
  },
  {
    title: "Forms",
    icon: FileText,
    featureId: "page_FormsAdmin",
    subItems: [
      {
        title: "Form Management",
        url: createPageUrl("FormManagement"),
        featureId: "page_FormManagement"
      },
      {
        title: "View Submissions",
        url: createPageUrl("FormSubmissions"),
        featureId: "page_FormSubmissions"
      }
    ]
  },
  {
    title: "Floater Management",
    url: createPageUrl("FloaterManagement"),
    icon: MousePointer2,
    featureId: "page_FloaterManagement"
  },
  {
    title: "Team Invite Settings",
    url: createPageUrl("TeamInviteSettings"),
    icon: Mail,
    featureId: "page_TeamInviteSettings"
  },
  {
    title: "Email Placeholders",
    url: createPageUrl("EmailPlaceholders"),
    icon: Mail,
    featureId: "page_EmailPlaceholders"
  },
  {
    title: "Data Export",
    url: createPageUrl("DataExport"),
    icon: Download,
    featureId: "page_DataExport"
  },
  {
    title: "Import Manager",
    url: createPageUrl("ImportManager"),
    icon: Upload,
    featureId: "page_ImportManager"
  },
  {
    title: "Site Map",
    url: createPageUrl("SiteMap"),
    icon: FileText,
    featureId: "page_SiteMap"
  },
  {
    title: "Support Management",
    url: createPageUrl("SupportManagement"),
    icon: HelpCircle,
    featureId: "page_SupportManagement"
  },
  {
    title: "Portal Navigation",
    url: createPageUrl("PortalNavigationManagement"),
    icon: Menu,
    featureId: "page_PortalNavigationManagement"
  },
  {
    title: "Mobile App Navigation",
    url: createPageUrl("MobileNavigationManagement"),
    icon: Smartphone,
    featureId: "system.mobile-navigation"
  },
  {
    title: "Tour Management",
    url: createPageUrl("TourManagement"),
    icon: Sparkles,
    featureId: "page_TourManagement"
  },
  {
    title: "Zoom Webinars",
    url: createPageUrl("ZoomWebinarProvisioning"),
    icon: Video,
    featureId: "page_ZoomWebinarProvisioning"
  },
  ];

// Circular toggle button on sidebar edge
function SidebarEdgeToggle() {
  const { state, toggleSidebar } = useSidebar();
  const isCollapsed = state === 'collapsed';
  
  return (
    <Tooltip>
      <TooltipTrigger asChild onFocus={(e) => e.preventDefault()}>
        <button
          onClick={toggleSidebar}
          className="w-6 h-6 bg-white border border-slate-200 rounded-full shadow-sm flex items-center justify-center hover:bg-slate-50 transition-colors cursor-pointer"
          data-testid="button-sidebar-toggle"
        >
          {isCollapsed ? (
            <ChevronRight className="w-4 h-4 text-slate-600" />
          ) : (
            <ChevronLeft className="w-4 h-4 text-slate-600" />
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">
        {isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      </TooltipContent>
    </Tooltip>
  );
}

// Separate component for sidebar footer content to use useSidebar hook
function SidebarFooterContent({ memberInfo, memberRole, handleLogout, portalNav }) {
  const { state } = useSidebar();
  const isCollapsed = state === 'collapsed';

  const userCard = portalNav?.userCard;
  const userCardBgStyle = userCard?.background ? buildPortalNavBackgroundStyle(userCard.background) : null;
  const hasUserCardBg = !!(userCardBgStyle && Object.keys(userCardBgStyle).length);
  const userCardTextStyle = userCard?.textColor ? { color: userCard.textColor } : undefined;

  if (!memberInfo) return null;
  
  if (isCollapsed) {
    // Show only icons when collapsed
    return (
      <div className="flex flex-col items-center gap-2 py-2">
        <Tooltip>
          <TooltipTrigger asChild onFocus={(e) => e.preventDefault()}>
            <div className="flex items-center justify-center">
              {memberInfo.google_id ? (
                <SiGoogle className="w-5 h-5 text-[#4285F4]" />
              ) : (
                <User className="w-5 h-5 text-slate-500" />
              )}
            </div>
          </TooltipTrigger>
          <TooltipContent side="right">
            {memberInfo.first_name} {memberInfo.last_name}
          </TooltipContent>
        </Tooltip>
        {memberInfo.hasTenantUserLink && (
          <Tooltip>
            <TooltipTrigger asChild onFocus={(e) => e.preventDefault()}>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => {
                  window.location.href = `https://${platformDomain(window.location.hostname)}/admin/dashboard`;
                }}
              >
                <ExternalLink className="w-4 h-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">Admin Dashboard</TooltipContent>
          </Tooltip>
        )}
        <Tooltip>
          <TooltipTrigger asChild onFocus={(e) => e.preventDefault()}>
            <Button
              variant="ghost"
              size="icon"
              style={portalNavItemStyle(portalNav, false)}
              className="nav-item-themed hover:bg-blue-50 hover:text-blue-700 transition-colors"
              onClick={handleLogout}
            >
              <LogOut className="w-4 h-4" style={portalNavIconStyle(portalNav, false)} />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right">Sign Out</TooltipContent>
        </Tooltip>
      </div>
    );
  }
  
  // Full content when expanded
  return (
    <div className="space-y-3">
      <div
        className={`px-3 py-2 rounded-lg${hasUserCardBg ? '' : ' bg-slate-50'}`}
        style={hasUserCardBg ? userCardBgStyle : undefined}
      >
        <div className="flex items-center gap-2 mb-1">
          {memberInfo.google_id ? (
            <SiGoogle className="w-4 h-4 text-[#4285F4]" />
          ) : (
            <User className="w-4 h-4 text-slate-500" style={userCardTextStyle} />
          )}
          <span className="text-sm font-medium text-slate-900" style={userCardTextStyle}>
            {memberInfo.first_name} {memberInfo.last_name}
          </span>
        </div>
        <p className="text-xs text-slate-500 pl-6 truncate" title={memberInfo.email} style={userCardTextStyle}>{memberInfo.email}</p>
        {memberRole && (
          <div className="pl-6 mt-2">
            <RoleBadge role={memberRole} className="text-xs" />
          </div>
        )}
      </div>
      {memberInfo.hasTenantUserLink && (
        <Button
          variant="ghost"
          className="w-full justify-start text-slate-600 hover:text-slate-900 hover:bg-slate-50"
          onClick={() => {
            window.location.href = `https://${platformDomain(window.location.hostname)}/admin/dashboard`;
          }}
        >
          <ExternalLink className="w-4 h-4 mr-2" />
          Admin Dashboard
        </Button>
      )}
      <Button
        variant="ghost"
        style={portalNavItemStyle(portalNav, false)}
        className="nav-item-themed w-full justify-start hover:bg-blue-50 hover:text-blue-700 transition-colors rounded-lg"
        onClick={handleLogout}
      >
        <LogOut className="w-4 h-4 mr-2 shrink-0" style={portalNavIconStyle(portalNav, false)} />
        <span>Sign Out</span>
      </Button>
    </div>
  );
}

// Per-tenant portal sidebar nav-item branding. Returns undefined when the
// tenant has no portalNav config so the default Tailwind classes apply (no
// visual regression); otherwise returns inline styles that override them.
function portalNavItemStyle(navTheme, isActive) {
  if (!navTheme) return undefined;
  if (isActive) {
    const style = {};
    if (navTheme.activeBackgroundColor) style.backgroundColor = navTheme.activeBackgroundColor;
    const color = navTheme.activeTextColor || navTheme.textColor;
    if (color) style.color = color;
    return Object.keys(style).length ? style : undefined;
  }
  return navTheme.textColor ? { color: navTheme.textColor } : undefined;
}

function portalNavIconStyle(navTheme, isActive) {
  if (!navTheme) return undefined;
  const color = isActive
    ? (navTheme.activeIconColor || navTheme.activeTextColor || navTheme.iconColor || navTheme.textColor)
    : (navTheme.iconColor || navTheme.textColor);
  return color ? { color } : undefined;
}

// Drives the colour of the structural (non-clickable) text in the portal nav
// pane — section headings ("Your Account"/"Navigation"/"Administration"), the
// "Organisation" label + org name, and the "Vouchers" label/amount. Returns the
// configured portalNav text colour so these stay legible against a custom nav
// background; returns undefined when unset so the existing slate/blue Tailwind
// classes apply unchanged (no visual regression for unbranded tenants).
function portalNavLabelStyle(navTheme) {
  if (!navTheme) return undefined;
  return navTheme.textColor ? { color: navTheme.textColor } : undefined;
}

// Navigation item component that handles both expanded (collapsible) and collapsed (popover) states
function CollapsibleNavItem({ item, location, variant = 'user', hasPendingPOs = false, navTheme = null, rememberKey = null }) {
  const { state } = useSidebar();
  const isCollapsed = state === 'collapsed';
  const [popoverOpen, setPopoverOpen] = useState(false);
  const Icon = item.icon;
  const isActive = isPortalMenuDestinationActive(item, location)
    || (item.subItems && item.subItems.some(sub => isPortalMenuDestinationActive(sub, location)));
  
  // New menu only: a group opened or closed by hand stays that way, and the
  // group holding the current page opens.
  const [open, setOpen] = useState(() => {
    if (!rememberKey) return isActive;
    try { return isActive || localStorage.getItem(rememberKey) === 'open'; } catch { return isActive; }
  });
  useEffect(() => { if (rememberKey && isActive) setOpen(true); }, [rememberKey, isActive]);
  const toggle = (next) => {
    setOpen(next);
    try { localStorage.setItem(rememberKey, next ? 'open' : 'closed'); } catch { /* private browsing */ }
  };

  // Variant-specific colors
  const colors = variant === 'admin' 
    ? { hover: 'hover:bg-warning/10 hover:text-warning', active: 'bg-warning/10 text-warning' }
    : { hover: 'hover:bg-blue-50 hover:text-blue-700', active: 'bg-blue-50 text-blue-700' };

  // Per-tenant portal-nav branding: inline styles override the Tailwind
  // colour classes when set, and stay undefined (no regression) when unset.
  const itemStyle = portalNavItemStyle(navTheme, isActive);
  const iconStyle = portalNavIconStyle(navTheme, isActive);
  const subItemStyle = (active) => portalNavItemStyle(navTheme, active);
  
  // When collapsed, show popover with submenu
  if (isCollapsed) {
    return (
      <SidebarMenuItem>
        <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
          <PopoverTrigger asChild>
            <SidebarMenuButton 
              tooltip={popoverOpen ? undefined : item.title}
              isActive={isActive}
              style={itemStyle}
              className={`nav-item-themed ${colors.hover} transition-colors rounded-lg mb-1 ${
                isActive ? `${colors.active} font-medium` : ''
              }`}
              data-testid={`button-nav-parent-${item.title.toLowerCase().replace(/\s+/g, '-')}`}
            >
              <Icon className="w-4 h-4 shrink-0" style={iconStyle} />
              <span className="group-data-[collapsible=icon]:hidden">{item.title}</span>
              <ChevronRight className="ml-auto w-4 h-4 group-data-[collapsible=icon]:hidden" />
            </SidebarMenuButton>
          </PopoverTrigger>
          <PopoverContent 
            side="right" 
            align="start" 
            sideOffset={8}
            className="w-48 p-1"
            data-testid={`popover-submenu-${item.title.toLowerCase().replace(/\s+/g, '-')}`}
          >
            <div className="space-y-1">
              {item.subItems.map(subItem => {
                const isSubItemActive = isPortalMenuDestinationActive(subItem, location);
                const isBookingsPage = subItem.url?.toLowerCase() === '/bookings';
                const showSubPendingPOWarning = hasPendingPOs && isBookingsPage && variant === 'user';
                return (
                  <PortalNavLink
                    key={subItem.title}
                    destination={subItem}
                    onClick={() => setPopoverOpen(false)}
                    style={subItemStyle(isSubItemActive)}
                    className={`nav-item-themed flex items-center gap-2 px-2 py-1.5 rounded-md text-sm ${
                      isSubItemActive ? `${colors.active} font-medium` : `${colors.hover}`
                    }`}
                    data-testid={`link-submenu-${subItem.title.toLowerCase().replace(/\s+/g, '-')}`}
                  >
                    <span className="flex-1">{subItem.title}</span>
                    {showSubPendingPOWarning && (
                      <Bell className="w-3 h-3 text-warning animate-pulse" />
                    )}
                  </PortalNavLink>
                );
              })}
            </div>
          </PopoverContent>
        </Popover>
      </SidebarMenuItem>
    );
  }
  
  // When expanded, use standard collapsible
  return (
    <Collapsible {...(rememberKey ? { open, onOpenChange: toggle } : { defaultOpen: isActive })}>
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>
          <SidebarMenuButton 
            tooltip={item.title}
            isActive={isActive}
            style={itemStyle}
            className={`nav-item-themed items-start h-auto min-h-8 group-data-[collapsible=icon]:items-center ${colors.hover} transition-colors rounded-lg mb-1 ${
              isActive ? `${colors.active} font-medium` : ''
            }`}
          >
            <Icon className="w-4 h-4 shrink-0 mt-0.5 group-data-[collapsible=icon]:mt-0" style={iconStyle} />
            <span className="group-data-[collapsible=icon]:hidden">{item.title}</span>
            <ChevronRight className="ml-auto w-4 h-4 mt-0.5 transition-transform group-data-[state=open]/collapsible:rotate-90 group-data-[collapsible=icon]:hidden" />
          </SidebarMenuButton>
        </CollapsibleTrigger>
      </SidebarMenuItem>
      <CollapsibleContent>
        <SidebarMenuSub>
          {item.subItems.map((subItem, index) => {
            const isSubItemActive = isPortalMenuDestinationActive(subItem, location);
            const isBookingsPage = subItem.url?.toLowerCase() === '/bookings';
            const showSubPendingPOWarning = hasPendingPOs && isBookingsPage && variant === 'user';
            return (
              <SidebarMenuSubItem key={subItem.title}>
                {subItem.subheading && subItem.subheading !== item.subItems[index - 1]?.subheading && (
                  <p className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400" style={portalNavLabelStyle(navTheme)}>
                    {subItem.subheading}
                  </p>
                )}
                <PortalNavLink
                  destination={subItem}
                  style={subItemStyle(isSubItemActive)}
                  className={`nav-item-themed flex items-start gap-3 px-3 py-2.5 rounded-lg text-sm ${
                    isSubItemActive ? `${colors.active} font-medium` : colors.hover
                  }`}
                >
                  <span className="flex-1">{subItem.title}</span>
                  {showSubPendingPOWarning && (
                    <Bell className="w-4 h-4 text-warning animate-pulse" data-testid="pending-po-warning-bell-sub" />
                  )}
                </PortalNavLink>
              </SidebarMenuSubItem>
            );
          })}
        </SidebarMenuSub>
      </CollapsibleContent>
    </Collapsible>
  );
}

// Clears the per-session "already surfaced the inbox popup" watermarks. Called
// on logout / session invalidation so that logging back in (even in the same
// browser tab) can show the popup again for still-unread messages. The
// persistent "don't remind me" watermark (localStorage) is intentionally left
// untouched.
function clearInboxPopupSessionFlags() {
  try {
    const keys = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (key && key.startsWith('inbox_popup_seen_')) keys.push(key);
    }
    keys.forEach((key) => sessionStorage.removeItem(key));
  } catch {
    // Storage can throw in private mode; nothing to clear then.
  }
}

export default function Layout({ children, currentPageName, authenticationOnly = false }) {
  const [eventMessagingAvailable, setEventMessagingAvailable] = useState(false);
  const isCanvasEditor = currentPageName === 'CanvasPageEditor' || currentPageName === 'CanvasPopupEditor';
  const location = useLocation();
  const navigate = useNavigate();
  const { getArticleListUrl, getMyArticlesUrl, articleDisplayName, isCustomSlug, urlSlug, publicSlug, viewSlug, editorSlug, mySlug } = useArticleUrl();
  const { memberLabelPlural, isCustomSlug: isCustomMemberTerm, getMemberListUrl } = useMemberTerminology();
  // Task #939: BNMS tenant gets Urbanist + extra Poppins weights (admin shell, for InstalledFonts previews).
  const tenantBranding = useTenantBranding();
  const isBnmsTenant = tenantBranding?.branding?.id === 'ff2df806-b321-4254-b651-3af11fccf1db';

  // Per-tenant authenticated-portal sidebar branding (Task #1826). Unset =>
  // null/'' so all surfaces fall back to the existing defaults (no regression).
  const portalNav = tenantBranding?.branding?.brandingConfig?.portalNav || null;
  const basePortalFont = tenantBranding?.branding?.brandingConfig?.basePortalFont || '';
  const portalNavBgStyle = portalNav?.background ? buildPortalNavBackgroundStyle(portalNav.background) : {};
  const hasPortalNavBg = Object.keys(portalNavBgStyle).length > 0;
  // Tenant-controllable background for the authenticated portal main content
  // area (Task #1841). When no config is stored we fall back to the default
  // slate→blue gradient Tailwind classes so existing tenants see no change.
  const portalPageBgStyle = portalNav?.pageBackground ? buildPortalNavBackgroundStyle(portalNav.pageBackground) : {};
  const hasPortalPageBg = Object.keys(portalPageBgStyle).length > 0;
  // Current-user card branding (signed-in member box at the bottom of the nav).
  const userCardBgStyle = portalNav?.userCard?.background ? buildPortalNavBackgroundStyle(portalNav.userCard.background) : null;
  const hasUserCardBg = !!(userCardBgStyle && Object.keys(userCardBgStyle).length);
  const userCardTextStyle = portalNav?.userCard?.textColor ? { color: portalNav.userCard.textColor } : undefined;
  // Shadcn's <Sidebar> paints its visible surface on an inner
  // [data-sidebar="sidebar"] div whose `bg-sidebar` background-color covers any
  // background-image set on the outer wrapper's `style` prop. So gradient/image
  // backgrounds must be applied directly to that inner div via a scoped CSS
  // rule (Task #1829), not through the outer style prop.
  const portalNavBgCss = hasPortalNavBg
    ? Object.entries(portalNavBgStyle)
        .map(([prop, value]) => `${prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}: ${value};`)
        .join(' ')
    : '';
  // Per-tenant hover colour for nav items (Task #1832). When set, scoped CSS
  // overrides the hardcoded blue/amber Tailwind hover classes on every element
  // tagged `.nav-item-themed` (sidebar buttons, collapsible triggers, popover
  // sub-links, and the mobile sheet). `!important` is required to beat both the
  // Tailwind hover utilities AND any inline non-hover colour set from textColor.
  const portalNavHoverBg = portalNav?.hoverBackgroundColor || '';
  const portalNavHoverText = portalNav?.hoverTextColor || '';
  const portalNavHoverCss = (portalNavHoverBg || portalNavHoverText)
    ? `.nav-item-themed:hover { ${portalNavHoverBg ? `background-color: ${portalNavHoverBg} !important;` : ''} ${portalNavHoverText ? `color: ${portalNavHoverText} !important;` : ''} }
       ${portalNavHoverText ? `.nav-item-themed:hover svg { color: ${portalNavHoverText} !important; }` : ''}`
    : '';
  const portalRootFont = basePortalFont
    ? `${basePortalFont}, Poppins, sans-serif`
    : 'Poppins, sans-serif';
  // Pull a Google font when a non-system base font is selected (skip the
  // already-imported Poppins and the locally-hosted Degular).
  const portalFontImportName = basePortalFont && !/poppins|degular/i.test(basePortalFont)
    ? basePortalFont.split(',')[0].trim().replace(/['"]/g, '')
    : '';

  const {
    setHasBanner,
    setPortalBanner,
    setMemberInfo: setContextMemberInfo,
    setOrganizationInfo: setContextOrganizationInfo,
    setMemberRole: setContextMemberRole,
    setIsFeatureExcluded: setContextIsFeatureExcluded,
    setRefreshOrganizationInfo: setContextRefreshOrganizationInfo,
    setReloadMemberInfo: setContextReloadMemberInfo,
    setSessionValidated,
    setAuthResolved,
    setCanvasMemberSnapshot,
    sessionRoleSnapshot,
    setSessionRoleSnapshot,
    setRetrySessionRole: setContextRetrySessionRole,
    forcePublicLayout,
    forceBlankLayout,
    chromeReady,
    pageOwned,
    authResolved,
    sessionValidated,
    confirmPortalShell,
  } = useLayoutContext();
  
  // Initialize from sessionStorage immediately to prevent flicker
  const [endingMasquerade, setEndingMasquerade] = useState(false);
  const [masqueradeReturnError, setMasqueradeReturnError] = useState('');
  const [memberInfo, setMemberInfo] = useState(() => {
    const stored = localStorage.getItem('agcas_member');
    if (!stored) return null;
    try {
      const parsed = stripTrustedMemberProjections(JSON.parse(stored));
      localStorage.setItem('agcas_member', JSON.stringify(parsed));
      return parsed;
    } catch {
      localStorage.removeItem('agcas_member');
      return null;
    }
  });
  useEffect(() => {
    let current = true;
    if (!memberInfo?.id) {
      setEventMessagingAvailable(false);
      return () => { current = false; };
    }
    eventMessagingApi.capabilities()
      .then(capabilities => {
        if (current) setEventMessagingAvailable(capabilities?.eventMessagingV1 === true && capabilities?.canStaff === true);
      })
      .catch(() => {
        if (current) setEventMessagingAvailable(false);
      });
    return () => { current = false; };
  }, [memberInfo?.id, memberInfo?.tenant_id]);
  const [organizationInfo, setOrganizationInfo] = useState(() => {
    const stored = localStorage.getItem('agcas_organization');
    return stored ? JSON.parse(stored) : null;
  });
  const authGenerationRef = useRef(0);
  const [authRevision, setAuthRevision] = useState(0);
  const [sessionError, setSessionError] = useState(null);
  const [sessionValidatedAt, setSessionValidatedAt] = useState(0);
  const [sessionRecoveryBlocked, setSessionRecoveryBlocked] = useState(false);
  const [sessionRecovering, setSessionRecovering] = useState(false);
  const retentionDeadlineRef = useRef(0);
  const recoveryCooldownRef = useRef(0);
  const { setSessionWorkPaused } = useLayoutContext();
  const pauseSessionWork = React.useCallback(value => {
    if (value) invalidateViewerProtectedWork();
    setViewerProtectedWorkPaused(value);
    setSessionWorkPaused(value);
  }, [setSessionWorkPaused]);
  useEffect(() => installViewerProtectedWorkGate(), []);
  const routineRevalidationRef = useRef(false);
  const routineRevalidationInFlightRef = useRef(false);
  const viewerSessionScope = getViewerSessionScope({
    tenantSlug: publicClient.getTenantSlug(),
    hostname: window.location.hostname,
    authRevision,
  });
  useViewerSessionPreload(viewerSessionScope,
    !retentionDeadlineRef.current || viewerSessionCanRecover());
  const { memberRole, roleStatus, roleError, retryRole } = useSessionMemberRole();
  const salesSettings = useSalesSettings();
  const quoteNaming = resolveQuoteNaming(salesSettings.data);

  const retrySessionRoleValidation = React.useCallback(() => {
    invalidateViewerProtectedWork();
    routineRevalidationRef.current = false;
    routineRevalidationInFlightRef.current = false;
    authGenerationRef.current += 1;
    invalidateViewerSessionRequest(viewerSessionScope);
    setSessionValidated(false);
    setAuthResolved(false);
    setSessionValidatedAt(0);
    retentionDeadlineRef.current = 0;
    setSessionRecoveryBlocked(false);
    setSessionRecovering(false);
    pauseSessionWork(true);
    setAuthRevision(value => value + 1);
  }, [viewerSessionScope, setSessionValidated, setAuthResolved, pauseSessionWork]);

  const revalidateViewerSession = React.useCallback(() => {
    // A routine check is not an authentication boundary. Keep the currently
    // verified, identity-matched portal and role mounted while the bounded
    // request is in flight; its authoritative outcome is committed below.
    if (!mayStartViewerSessionRecovery({
      inFlight: routineRevalidationInFlightRef.current,
      cooldownUntil: recoveryCooldownRef.current,
      // The first due check must start its retention clock even offline.
      // Subsequent blocked recovery requires an available transport.
      available: !retentionDeadlineRef.current || viewerSessionCanRecover(),
    })) return;
    recoveryCooldownRef.current = Date.now() + VIEWER_SESSION_RECOVERY_COOLDOWN_MS;
    if (!retentionDeadlineRef.current) {
      retentionDeadlineRef.current = Date.now() + VIEWER_SESSION_RETENTION_MS;
    }
    if (sessionRecoveryBlocked) setSessionRecovering(true);
    routineRevalidationRef.current = true;
    routineRevalidationInFlightRef.current = true;
    authGenerationRef.current += 1;
    invalidateViewerSessionRequest(viewerSessionScope);
    setAuthRevision(value => value + 1);
  }, [viewerSessionScope, sessionRecoveryBlocked]);

  useEffect(() => {
    if (!sessionError || !memberInfo || !retentionDeadlineRef.current) return undefined;
    const recover = () => revalidateViewerSession();
    window.addEventListener('focus', recover);
    window.addEventListener('online', recover);
    document.addEventListener('visibilitychange', recover);
    return () => {
      window.removeEventListener('focus', recover);
      window.removeEventListener('online', recover);
      document.removeEventListener('visibilitychange', recover);
    };
  }, [sessionError, memberInfo, revalidateViewerSession]);

  const queryClient = useQueryClient();
  useEffect(() => {
    const rejectSession = () => {
      authGenerationRef.current += 1;
      invalidateViewerSessionRequest(viewerSessionScope);
      pauseSessionWork(true);
      setSessionValidated(false);
      setAuthResolved(true);
      setSessionError(null);
      setMemberInfo(null);
      setOrganizationInfo(null);
      setContextMemberInfo(null);
      localStorage.removeItem('agcas_member');
      localStorage.removeItem('agcas_organization');
      void queryClient.cancelQueries();
      queryClient.clear();
      // This is now a confirmed guest, not an unavailable retained member.
      // Permit public/mixed guest flows; the invalidation epoch still fences
      // all requests started under the rejected identity.
      pauseSessionWork(false);
    };
    window.addEventListener('viewer-session-rejected', rejectSession);
    return () => window.removeEventListener('viewer-session-rejected', rejectSession);
  }, [queryClient, viewerSessionScope, pauseSessionWork, setSessionValidated, setAuthResolved, setContextMemberInfo]);
  useEffect(() => subscribeRoleSettingsCopy(() => {
    // Access lives both in React Query and in the trusted /auth/me projection.
    // Broad invalidation includes dynamic field-permission/category query keys.
    retrySessionRoleValidation();
    void refreshRoleSettingsQueries(queryClient);
  }), [queryClient, retrySessionRoleValidation]);

  useEffect(() => {
    setContextRetrySessionRole(() => retrySessionRoleValidation());
    return () => setContextRetrySessionRole(null);
  }, [retrySessionRoleValidation, setContextRetrySessionRole]);

  const [aiAssistantOpen, setAiAssistantOpen] = useState(false);

  const mainContentRef = React.useRef(null);
  const sidebarContentRef = React.useRef(null);
  const lastActivityUpdateRef = React.useRef(null);
  
  // Mobile navigation menu state
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // Bookmarks drawer state
  const [bookmarkDrawerOpen, setBookmarkDrawerOpen] = useState(false);
  const [navMode, setNavMode] = useState('member');

  const { hasPendingPOs, pendingPOCount, isLoading: pendingPOsLoading } = usePendingPurchaseOrders();
  
  console.log('[Layout] hasPendingPOs:', hasPendingPOs, 'count:', pendingPOCount, 'isLoading:', pendingPOsLoading);

  // Fetch global border radius setting - use public API for all users (it's public-safe)
  const DEFAULT_BORDER_RADIUS = '8px';

const { data: borderRadiusSetting = DEFAULT_BORDER_RADIUS } = useQuery({
  queryKey: ['borderRadiusSetting'],
  queryFn: async () => {
    try {
      const setting = await publicClient.getSystemSetting('global_border_radius');
      if (setting && setting.setting_value) {
        return String(setting.setting_value);
      }
      return DEFAULT_BORDER_RADIUS;
    } catch (error) {
      console.error('Error loading border radius setting:', error);
      return DEFAULT_BORDER_RADIUS;
    }
  }
});

// Fetch portal logo settings including home page slug and favicon (tenant-scoped with fallback)
const { data: portalLogoSettings, isSuccess: portalLogoResolved } = useQuery({
  queryKey: ['portal-logo-settings'],
  queryFn: async () => {
    try {
      const data = await publicClient.getPortalBranding();
      return { 
        logoUrl: data.logoUrl || '', 
        logoHeight: data.logoHeight || 'medium', 
        logoLink: data.logoLink || '', 
        homePageSlug: data.homePageSlug || '', 
        faviconUrl: data.faviconUrl || '',
        tenantName: data.tenantName || ''
      };
    } catch (error) {
      console.error('Error loading portal logo settings:', error);
      return { logoUrl: '', logoHeight: 'medium', logoLink: '', homePageSlug: '', faviconUrl: '', tenantName: '' };
    }
  }
});

// Dynamically update favicon when setting changes
useEffect(() => {
  if (!portalLogoSettings) return;
  const faviconUrl = '/favicon-192.png';
  const iconLinks = document.querySelectorAll("link[rel~='icon']");
  if (iconLinks.length > 0) {
    iconLinks.forEach((link) => {
      link.type = 'image/png';
      link.sizes = '192x192';
      if (link.getAttribute('href') !== faviconUrl) {
        link.href = faviconUrl;
      }
    });
  } else {
    const newLink = document.createElement('link');
    newLink.rel = 'icon';
    newLink.href = faviconUrl;
    newLink.type = 'image/png';
    newLink.sizes = '192x192';
    document.head.appendChild(newLink);
  }
}, [portalLogoSettings?.faviconUrl, portalLogoSettings]);

// Compute logo height in pixels
const logoHeightPx = useMemo(() => {
  const height = portalLogoSettings?.logoHeight || 'medium';
  switch (height) {
    case 'small': return 40;
    case 'large': return 80;
    default: return 60;
  }
}, [portalLogoSettings?.logoHeight]);

// Compute default logo link - use explicit link, then home page slug, then Events
const defaultLogoHref = useMemo(() => {
  if (portalLogoSettings?.logoLink) {
    return portalLogoSettings.logoLink;
  }
  if (portalLogoSettings?.homePageSlug) {
    return `/${portalLogoSettings.homePageSlug}`;
  }
  return createPageUrl('Events');
}, [portalLogoSettings?.logoLink, portalLogoSettings?.homePageSlug]);


  // Fetch member record for profile photo
const { data: memberRecord } = useQuery({
  queryKey: ['memberRecord', memberInfo && memberInfo.email],
  enabled: !!(memberInfo && memberInfo.email),
  refetchOnMount: false,
  queryFn: async () => {
    try {
      const data = await base44.entities.Member.list({ 
        filter: { email: memberInfo.email } 
      });
      return data && data.length > 0 ? data[0] : null;
    } catch (error) {
      console.error('Error loading memberRecord:', error);
      return null;
    }
  },
});

const { config: aiPersona, identityKey: aiIdentityKey } = useTenantAiAssistant({
  memberId: memberInfo?.id,
  memberTenantId: memberInfo?.tenant_id,
  sessionValidated: authResolved && sessionValidated,
  sessionScope: viewerSessionScope,
});
const aiEnabled = aiPersona?.enabled === true;
useEffect(() => {
  if (!aiEnabled) setAiAssistantOpen(false);
}, [aiEnabled]);
const aiPersonaName = (aiPersona?.name || "Dougal").trim() || "Dougal";
const aiPersonaAvatarUrl = aiPersona?.avatarUrl || dougalAvatar;
const aiPersonaInitial = aiPersonaName.charAt(0).toUpperCase();
const aiLauncherStyle = resolveMemberAiLauncherStyle(aiPersona || {});
function renderAiLauncher(mobile = false) {
  if (!memberInfo || !aiEnabled || isFeatureExcluded('support.member-ai')) return null;
  return (
    <div className="mb-2 group-data-[collapsible=icon]:px-0">
      <Button type="button" onClick={() => {
        if (mobile) setMobileMenuOpen(false);
        setAiAssistantOpen(true);
      }}
        className={`w-full justify-start gap-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0 ${aiLauncherStyle?.["--ai-bg"] ? "bg-[var(--ai-bg)] hover:bg-[var(--ai-hover)] focus-visible:bg-[var(--ai-hover)]" : ""}`}
        style={aiLauncherStyle} aria-label={`Ask ${aiPersonaName}`} title={`Ask ${aiPersonaName}`} data-testid="button-ask-ai">
        <Avatar className="h-5 w-5 shrink-0">
          <AvatarImage src={aiPersonaAvatarUrl} alt={aiPersonaName} />
          <AvatarFallback className="text-[10px]">{aiPersonaInitial}</AvatarFallback>
        </Avatar>
        <span className="group-data-[collapsible=icon]:hidden">{`Ask ${aiPersonaName}`}</span>
      </Button>
    </div>
  );
}

const navigation = usePortalNavigation(roleStatus);
const navigationStatus = navigation.status;
const navigationError = roleStatus === 'ready' ? navigation.error : roleError;
const retryNavigation = roleStatus === 'ready' ? navigation.retry : retryRole;
const dynamicNavItems = navigation.menu;
const myGroupAssignments = navigation.groups;
const groupAssignmentsFetched = navigation.groupsFetched;
const viewableCustomObjects = navigation.objects;
const viewableCustomObjectsFetched = navigation.objectsFetched;
const { data: internalReportCatalog, isFetched: internalReportCatalogFetched, isError: internalReportCatalogError } = useQuery({
  queryKey: ["internal-report-catalog", viewerSessionScope, memberInfo?.role_id],
  enabled: Boolean(authResolved && sessionValidated && memberInfo?.id && roleStatus === "ready"),
  queryFn: async () => {
    const response = await fetch("/api/internal-reports/catalog", { credentials: "include", cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !Array.isArray(data.reports)) throw new Error("Internal report destinations are unavailable.");
    return data.reports;
  },
  retry: false,
  staleTime: 15_000,
  refetchInterval: 30_000,
});
const internalReportCatalogReady = roleStatus === "ready" && internalReportCatalogFetched
  && !internalReportCatalogError && Array.isArray(internalReportCatalog);
const internalReportDestinationIds = useMemo(() => new Set((internalReportCatalog || [])
  .map((report) => `${report.object_id}:${report.report_id}`)), [internalReportCatalog]);
// Replace, including with an empty overlay, on every authority transition.
// No asynchronous completion callback may mutate this singleton.
setDbRoleAccessOverlay(navigation.hierarchy);
const navigationOverlay = useMemo(() => buildOverlayHierarchy(navigation.hierarchy), [navigation.hierarchy]);
// Filtering uses this render's hierarchy, not mutable global ownership.
const isResourceExcluded = React.useCallback(
  (excluded, resourceId) => isResourceExcludedWithOverlay(excluded, resourceId, undefined, navigationOverlay),
  [navigationOverlay],
);

// True when the current member has at least one MemberGroupAssignment with
// is_group_admin === true and no expiry (or an expiry in the future). Expiry is
// evaluated the same way as the existing group-admin checks (MemberGroupDetail).
const isCurrentMemberGroupAdmin = useMemo(() => {
  const nowIso = new Date().toISOString();
  return (myGroupAssignments || []).some((a) => {
    if (a.is_group_admin !== true) return false;
    if (!a.expires_at) return true;
    return new Date(a.expires_at).toISOString() > nowIso;
  });
}, [myGroupAssignments]);

const viewableCustomObjectIds = useMemo(
  () => new Set(viewableCustomObjects.map(object => object.objectId)),
  [viewableCustomObjects],
);

// Fetch page visibility settings from public system_settings API
const { data: pageVisibilitySettings = {}, isFetched: visibilitySettingsFetched, error: visibilitySettingsError, refetch: retryVisibilitySettings } = useQuery({
  queryKey: ['page-visibility-settings', viewerSessionScope.split(':')[0]],
  refetchOnMount: false,
  staleTime: 60000,
  queryFn: async () => {
    try {
      const setting = await publicClient.getSystemSetting('page_visibility_settings');
      if (setting?.setting_value) {
        try {
          const parsed = JSON.parse(setting.setting_value);
          if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
            && Object.values(parsed).every(value => ['public', 'hybrid', 'portal'].includes(value))) {
            return parsed;
          }
          throw new Error('Page visibility settings are invalid.');
        } catch (parseError) {
          throw parseError;
        }
      }
      return {};
    } catch (error) {
      console.error('Error loading page visibility settings:', error);
      throw error;
    }
  },
});

// Helper to get page visibility from dynamic settings or fallback to default
const getPageVisibility = (pageName) => {
  // Assignment access is resolved by the public API (including invitation,
  // tenant, window and ordinary member-only checks), not FormView's generic
  // portal setting. This exposes only the resolver shell, never a form.
  if (pageName === 'FormView' && /^\/survey\/[^/]+\/?$/i.test(location.pathname)) return 'hybrid';
  // Render only the request shell before login. The page verifies a validated
  // member session, and every data/action endpoint enforces member ownership.
  if (pageName === 'MembershipChange') return 'hybrid';
  // A valid external certificate secret is authorised by its own public API.
  // Tenant portal visibility settings must not impose a normal member login.
  if (pageName === 'AwardCertificate' || pageName === 'AwardApplication'
    || (pageName === 'FormView' && new URLSearchParams(location.search).has('externalApplicant'))) return 'hybrid';
  // First check dynamic settings
  if (pageVisibilitySettings[pageName]) {
    return pageVisibilitySettings[pageName];
  }
  // Fallback to default behavior based on hardcoded arrays
  if (publicPages.includes(pageName)) return 'public';
  if (hybridPages.includes(pageName)) return 'hybrid';
  return 'portal';
};

// Map page names to portal page identifiers for banner matching
// These identifiers must match the PORTAL_PAGES values in PageBannerManagement.jsx
const pageToPortalPageMap = {
  'Events': 'portal_events',
  'Bookings': 'portal_bookings',
  'MyTickets': 'portal_my_tickets',
  'BuyProgramTickets': 'portal_buy_tickets',
  'MemberDirectory': 'portal_member_directory',
  'OrganisationDirectory': 'portal_org_directory',
  'MemberGroups': 'portal_member_groups',
  'Resources': 'portal_resources',
  'Articles': 'portal_articles',
  'Team': 'portal_team',
  'Balances': 'portal_balances',
  'History': 'portal_history',
  'Profile': 'portal_profile',
  'MyOrganisation': 'portal_my_organisation',
  'JobBoard': 'portal_job_board',
  'News': 'portal_news',
  'NewsView': 'portal_news_view',
  'MyJobPostings': 'portal_my_job_postings',
  'Preferences': 'portal_about_me',
  'about-me': 'portal_about_me',
  'Support': 'portal_support',
  'Dashboard': 'portal_dashboard',
  'Forum': 'portal_forum',
  'ForumThread': 'portal_forum'
};

// Get the portal page identifier for the current page
// Handle dynamic article routes (e.g., /blogs when display name is "Blogs")
const getPortalPageId = () => {
  // First check if there's a direct mapping
  if (pageToPortalPageMap[currentPageName]) {
    return pageToPortalPageMap[currentPageName];
  }
  
  // If currentPageName is "_DynamicPage", check if the path matches a custom article route
  if (currentPageName === '_DynamicPage' && isCustomSlug && urlSlug) {
    const pathname = location.pathname.toLowerCase();
    
    // Check if the path matches the custom article slug patterns
    if (pathname === `/${urlSlug}`) {
      return 'portal_articles';
    }
    if (pathname === `/my${urlSlug}`) {
      return 'portal_my_articles';
    }
  }
  
  return null;
};

const currentPortalPageId = getPortalPageId();

// Debug logging for banner matching
console.log('[Layout] currentPageName:', currentPageName, 'currentPortalPageId:', currentPortalPageId);

// Fetch ALL portal banners for the current page (authenticated users only)
// PublicLayout handles banners for unauthenticated users via publicClient.listBanners()
const { data: portalBanners = [] } = useQuery({
  queryKey: ['portal-banners', currentPortalPageId, !!memberInfo],
  enabled: !!currentPortalPageId && !!memberInfo,
  refetchOnMount: false,
  queryFn: async () => {
    try {
      const banners = await base44.entities.PageBanner.list({
        filter: { is_active: true },
        sort: { display_order: 'asc' }
      });
      
      if (currentPageName === 'MyOrganisation' || currentPageName === 'JobBoard') {
        console.log('[Layout] DEBUG - looking for:', currentPortalPageId);
        console.log('[Layout] All banners:', banners?.length);
        banners?.forEach(b => {
          console.log('[Layout] Banner:', b.name, 'type:', b.banner_type, 'position:', b.page_position, 'associated_pages:', b.associated_pages);
        });
      }
      
      const matchingBanners = banners?.filter(banner => 
        banner.associated_pages && 
        Array.isArray(banner.associated_pages) && 
        banner.associated_pages.includes(currentPortalPageId)
      ) || [];
      
      console.log('[Layout] Matched banners for', currentPageName, ':', matchingBanners.length);
      return matchingBanners;
    } catch (error) {
      console.error('Error loading portal banners:', error);
      return [];
    }
  },
});

// Split banners by page_position
const topBanners = useMemo(() => 
  portalBanners.filter(b => !b.page_position || b.page_position === 'top'),
  [portalBanners]
);

const belowFirstElementBanners = useMemo(() => 
  portalBanners.filter(b => b.page_position === 'below_first_element'),
  [portalBanners]
);

// For backward compatibility - check if any banner exists for hasBanner state
const portalBanner = topBanners[0] || null;

// Get the layout context to update banner status and share member/org info
// Note: isAdmin removed - access control now uses isFeatureExcluded() exclusively
// Update the context whenever the portal banner changes
useEffect(() => {
  setHasBanner(!!portalBanner);
  setPortalBanner(portalBanner || null);
}, [portalBanner, setHasBanner, setPortalBanner]);

// Update the context with member and organization info for child pages
useEffect(() => {
  setContextMemberInfo(memberInfo);
}, [memberInfo, setContextMemberInfo]);

useEffect(() => {
  setContextOrganizationInfo(organizationInfo);
}, [organizationInfo, setContextOrganizationInfo]);

useEffect(() => {
  setContextMemberRole(memberRole);
}, [memberRole, setContextMemberRole]);

  const publicPages = ["Home", "Login", "ResetPassword", "UnpackedInternationalEmployability", "PublicEvents", "PublicComplexEvents", "PublicAbout", "PublicContact", "PublicResources", "PublicArticles", "PublicNews", "sharon", "content", "Search", "search", "SearchResults"];
  
  // Hybrid pages that work both as public (for non-members) and portal (for members)
  // "_DynamicPage" is a special marker for CMS pages (e.g. /homely) that handle their own auth
  // "HomePageRedirect" handles the root path "/" and can show either a public IEdit page or Events
  // Hosted provider callbacks are hybrid: guests need the public tenant shell
  // without a login redirect, while authenticated members retain portal chrome.
  const hybridPages = ["PostJob", "ArticleView", "GalleryDirectory", "GalleryView", "NewsView", "icontent", "ViewPage", "OrganisationDirectory", "JobBoard", "JobDetails", "JobPostSuccess", "DirectDebitReturn", "MonthlyCardReturn", "_DynamicPage", "HomePageRedirect", "Events", "EventDetails", "ComplexEventDetail", "FormView", "Resources"];
  hybridPages.push("Judging", "AwardCertificate", "AwardApplication", "ArticlePreview");
  hybridPages.push("SharedCustomObjectReport");
  hybridPages.push("EventReservation");
  hybridPages.push("MemberGroups", "MemberGroupDetail");
  hybridPages.push("CourseCatalogue", "CourseDetail");
  
  const adminPages = ["RoleManagement", "RoleAccessConfigManagement", "MemberRoleAssignment", "TeamMemberManagement", "CustomObjectsAdmin", "DiscountCodeManagement", "EventSettings", "CancellationRequests", "TicketSalesAnalytics", "PendingPurchaseOrdersReport", "MonthlyFinanceReport", "MembershipPaymentReport", "EventRegistrationReport", "EventBudgetReport", "SurveyReports", "AIReports", "AccessibilityAudits", "MembershipTierManagement", "MembershipSettings", "ResourceSettings", "ResourceManagement", "TagManagement", "ResourceAuthorSettings", "TourManagement", "FileManagement", "JobPostingManagement", "JobBoardSettings", "IEditPageManagement", "IEditTemplateManagement", "PageBannerManagement", "NavigationManagement", "MemberHandleManagement", "ButtonElements", "ButtonStyleManagement", "AwardManagement", "WallOfFameManagement", "TeamInviteSettings", "FormManagement", "FormSubmissions", "FloaterManagement", "MemberDirectorySettings", "SupportManagement", "PageVisibilitySettings", "CreateComplexEvent", "PhotoGalleries", "EventCheckIn", "EventCheckInDashboard", "EventsMessaging", "CanvasLinksManager"];

  adminPages.push("EventFunnels");

  // Pages that should use the bare layout (no new header/footer)
  adminPages.push("NMCMembershipReport");
  adminPages.push("Awards");
  adminPages.push("PopupManagement");
  adminPages.push("CanvasPopupEditor");
  adminPages.push("StripePayoutReport");
  adminPages.push("PublicInvoicePoReport");
  adminPages.push("ComplimentaryMembershipReport");
  adminPages.push("BadgeTemplates");
  adminPages.push("PrintStations");
  adminPages.push("EventAnnouncements");
  adminPages.push("MobileNavigationManagement");
  const bareLayoutPages = [];

  // Note: hasAdminNavAccess() removed - admin navigation visibility is now determined
  // purely by whether any admin items remain after feature exclusion filtering.
  // The admin section will show if filteredAdminNavigationItems.length > 0

  // Helper function to check if a feature is excluded for the current member
  // Uses the new hierarchical role visibility system
  const packageAccess = usePackageAccess();
  const isFeatureExcluded = React.useCallback((featureId) => {
    if (migrateLegacyFeatureId(featureId) === NMC_REPORT_FEATURE
      && (!isBnmsTenant || !sessionValidated || memberInfo?.tenant_id !== BNMS_TENANT_ID
        || roleStatus !== 'ready'
        || isResourceExcluded([
          ...(memberRole?.excluded_features || []),
          ...(memberInfo?.member_excluded_features || []),
        ], 'admin.role-management'))) return true;
    if (!memberInfo || !featureId) return false;
    if (roleStatus !== 'ready') return true;
    const customObjectId = getCustomObjectIdFromPortalRoleAccessId(featureId);
    if (customObjectId) return !viewableCustomObjectIds.has(customObjectId);

    // Group-admin grant path: members who admin at least one (non-expired) group
    // can always reach the Support page even when their role/member settings
    // exclude it. Scoped narrowly to the Support feature so nothing else changes.
    if (isCurrentMemberGroupAdmin && migrateLegacyFeatureId(featureId) === 'support.help') {
      return false;
    }

    // Combine role-level exclusions with member-specific exclusions
    const roleExclusions = memberRole?.excluded_features || [];
    const memberExclusions = memberInfo.member_excluded_features || [];
    const allExclusions = [...new Set([...roleExclusions, ...memberExclusions])];
    
    // Use the new hierarchical checking that handles legacy IDs and module/page/feature hierarchy
    return isResourceExcluded(allExclusions, featureId);
  }, [memberInfo, roleStatus, viewableCustomObjectIds, isCurrentMemberGroupAdmin, memberRole, isBnmsTenant, sessionValidated, isResourceExcluded]);

  // Unread inbox summary for the nav bell badge AND the login popup. Only
  // fetched for members who can reach the inbox, so excluded members never hit a
  // 403.
  const hasInboxAccess = !!memberInfo && !isFeatureExcluded("communication.inbox");
  const inboxUnreadSummary = useInboxUnreadSummary({ enabled: hasInboxAccess });
  const inboxUnreadCount = inboxUnreadSummary.unreadCount;

  // One-time "you have unread messages" popup shown after login. State lives
  // here; the trigger effect runs later, after `authResolved` is in scope.
  const [inboxPopupOpen, setInboxPopupOpen] = useState(false);
  const alertPreferences = useInboxAlertPreferences({
    memberInfo, enabled: hasInboxAccess && sessionValidated,
  });
  const [alertSaveError, setAlertSaveError] = useState(null);

  const alertScope = `${memberInfo?.tenant_id}:${memberInfo?.id}:${alertPreferences.data?.login_key}`;
  const activeAlertScope = useRef();
  activeAlertScope.current = sessionValidated && hasInboxAccess ? alertScope : null;
  const handleInboxPopupAction = async (field = 'acknowledged', view = false) => {
    if (alertPreferences.saving) return;
    const scope = activeAlertScope.current;
    setAlertSaveError(null);
    try {
      await alertPreferences.save({ [field]: true });
      if (!scope || activeAlertScope.current !== scope) return;
      setInboxPopupOpen(false);
      if (view) navigate("/inbox");
    } catch {
      if (scope && activeAlertScope.current === scope) setAlertSaveError(
        'Your choice could not be saved. Please try your action again.',
      );
    }
  };

  // Mapping of page names to their correct feature IDs
  // This maps currentPageName to the feature ID used in AVAILABLE_FEATURES
  const pageToFeatureIdMap = {
    // User navigation pages use page_user_* pattern
    'BuyProgramTickets': 'page_user_BuyProgramTickets',
    'Events': 'page_user_Events',
    'Bookings': 'page_user_Bookings',
    'MyTickets': 'page_user_MyTickets',
    'waitingList': 'page_user_MyTickets',
    'Balances': 'page_user_Balances',
    'History': 'page_user_History',
    'CpdPoints': 'cpd.member_cpd',
    'Team': 'page_user_Team',
    'MemberDirectory': 'page_user_MemberDirectory',
    'OrganisationDirectory': 'page_user_OrganisationDirectory',
    'MyOrganisation': 'page_user_MyOrganisation',
    'Resources': 'page_user_Resources',
    'Articles': 'page_user_Articles',
    'News': 'page_user_News',
    'MyJobPostings': 'page_user_MyJobPostings',
    'Preferences': 'page_user_Preferences',
    'about-me': 'user.about-me',
    'Support': 'page_user_Support',
    'SalesDashboard': 'sales.dashboard',
    'SalesPipeline': 'sales.pipeline',
    'SalesOpportunities': 'sales.opportunities',
    'SalesQuotes': 'sales.quotes',
    'SalesRoute': 'sales.view',
    'SalesProducts': 'sales.products',
    'SalesBundles': 'sales.bundles',
    'SalesTasks': 'sales.tasks',
    'SalesReports': 'sales.reports',
    'SalesSettings': 'sales.settings',
    // Admin navigation pages use page_admin_* pattern  
    'NewsSettings': 'page_admin_NewsSettings',
    'ArticlesSettings': 'page_admin_ArticlesSettings',
    'RoleManagement': 'page_admin_RoleManagement',
    'RoleAccessConfigManagement': 'page_admin_RoleAccessConfigManagement',
    'MemberRoleAssignment': 'page_admin_MemberRoleAssignment',
    'TeamMemberManagement': 'page_admin_TeamMemberManagement',
    'MemberHandleManagement': 'page_admin_MemberHandleManagement',
    'CustomObjectsAdmin': 'admin.data-studio',
    'MemberDirectorySettings': 'page_admin_MemberDirectorySettings',
    'DiscountCodeManagement': 'page_admin_DiscountCodeManagement',
    'EventSettings': 'page_admin_EventSettings',
    'EventFunnels': 'events.browse-events.create',
    'CancellationRequests': 'page_admin_CancellationRequests',
    'TicketSalesAnalytics': 'page_admin_TicketSalesAnalytics',
    'PendingPurchaseOrdersReport': 'page_admin_PendingPurchaseOrdersReport',
    'MonthlyFinanceReport': 'page_admin_MonthlyFinanceReport',
    'MembershipPaymentReport': 'page_admin_MembershipPaymentReport',
    'StripePayoutReport': 'commerce.stripe-payout-report',
    'NMCMembershipReport': NMC_REPORT_FEATURE,
    'EventRegistrationReport': 'page_admin_EventRegistrationReport',
    'PublicInvoicePoReport': 'events.public-invoice-po-report',
    'ComplimentaryMembershipReport': 'page_admin_ComplimentaryMembershipReport',
    'BadgeTemplates': 'events.badge-templates',
    'PrintStations': 'events.print-stations',
    'EventAnnouncements': 'events.announcements',
    'EventBudgetReport': 'page_admin_EventBudgetReport',
    'SurveyReports': 'page_admin_SurveyReports',
    'OrganisationEngagementReport': 'reports.org-engagement',
    'AIReports': 'page_admin_AIReports',
    'AccessibilityAudits': 'page_admin_AccessibilityAudits',
    'CanvasLinksManager': 'page_admin_CanvasLinksManager',
    'EventCheckInDashboard': 'page_admin_EventCheckInDashboard',
    'EventsMessaging': 'page_EventCheckInDashboard',
    'MembershipTierManagement': 'page_admin_MembershipTierManagement',
    'MembershipSettings': 'page_MembershipSettings',
    'AwardManagement': 'page_admin_AwardManagement',
    'Awards': 'awards.management',
    'CategoryManagement': 'page_admin_CategoryManagement',
    'ResourceSettings': 'page_admin_ResourceSettings',
    'ResourceManagement': 'page_admin_ResourceManagement',
    'TagManagement': 'page_admin_TagManagement',
    'FileManagement': 'page_admin_FileManagement',
    'JobPostingManagement': 'page_admin_JobPostingManagement',
    'JobBoardSettings': 'page_admin_JobBoardSettings',
    'IEditPageManagement': 'page_admin_IEditPageManagement',
    'PopupManagement': 'page_admin_PopupManagement',
    'CanvasPopupEditor': 'page_admin_CanvasPopupEditor',
    'IEditTemplateManagement': 'page_admin_IEditTemplateManagement',
    'PageBannerManagement': 'page_admin_PageBannerManagement',
    'NavigationManagement': 'page_admin_NavigationManagement',
    'ButtonElements': 'page_admin_ButtonElements',
    'ButtonStyleManagement': 'page_admin_ButtonStyleManagement',
    'WallOfFameManagement': 'page_admin_WallOfFameManagement',
    'InstalledFonts': 'page_admin_InstalledFonts',
    'FormManagement': 'page_admin_FormManagement',
    'FormSubmissions': 'page_admin_FormSubmissions',
    'FloaterManagement': 'page_admin_FloaterManagement',
    'TeamInviteSettings': 'page_admin_TeamInviteSettings',
    'DataExport': 'page_admin_DataExport',
    'ImportManager': 'page_admin_ImportManager',
    'SiteMap': 'page_admin_SiteMap',
    'SupportManagement': 'page_admin_SupportManagement',
    'PortalNavigationManagement': 'page_admin_PortalNavigationManagement',
    'MobileNavigationManagement': 'system.mobile-navigation',
    'PortalMenuManagement': 'page_admin_PortalMenuManagement',
    'TourManagement': 'page_admin_TourManagement',
    'MemberGroupManagement': 'page_admin_MemberGroupManagement',
    'PageVisibilitySettings': 'page_admin_PageVisibilitySettings',
    'Forum': 'page_user_Forum',
    'ForumThread': 'page_user_Forum',
    'ForumManagement': 'page_admin_ForumManagement',
    'CreateComplexEvent': 'page_admin_ComplexEvents',
    'PhotoGalleries': 'page_admin_PhotoGalleries',
    'GalleryDirectory': 'content.gallery.directory',
  };

  // Helper function to check if current page is excluded
  const isCurrentPageExcluded = () => {
    // This first version admits any verified team member (and authorised desk
    // members). The page and every API operation use server capabilities; an
    // unrelated legacy admission grant must not override that scoped decision.
    if (currentPageName === 'EventsMessaging') return false;
    // Member ownership still requires normal authentication. External shells
    // instead use independently verified scoped credentials; neither grants
    // an administrative awards capability or legacy badge-awards access.
    if (currentPageName === 'AwardApplications' || currentPageName === 'AwardCertificate' || currentPageName === 'AwardApplication'
      || (currentPageName === 'FormView' && new URLSearchParams(location.search).has('externalApplicant'))) return false;
    const customObjectId = getCustomObjectIdFromPortalPath(location.pathname);
    if (customObjectId) return !viewableCustomObjectIds.has(customObjectId);
    // Use the mapped feature ID if available, otherwise fall back to legacy pattern
    const pageFeatureId = pageToFeatureIdMap[currentPageName] || `page_${currentPageName}`;
    return isFeatureExcluded(pageFeatureId);
  };

  // Helper function to check if current page requires admin access
  const isCurrentPageAdminOnly = () => {
    return adminPages.includes(currentPageName);
  };

  // Function to reload member info from sessionStorage
  const inPlaceLoginShell = useRef(null);
  useEffect(() => {
    if (inPlaceLoginShell.current?.path !== location.pathname) inPlaceLoginShell.current = null;
  }, [location.pathname]);
  const reloadMemberInfo = (options = {}) => {
    if (options.preserveLayout) {
      inPlaceLoginShell.current = { path: location.pathname, public: isPublicPage() };
    }
    // Storage remains useful for the legacy UI, but never authorises Canvas
    // values. Revalidate after profile/account changes.
    authGenerationRef.current += 1;
    invalidateViewerSessionRequest(viewerSessionScope);
    setSessionValidated(false);
    setAuthResolved(false);
    setSessionValidatedAt(0);
    routineRevalidationRef.current = false;
    routineRevalidationInFlightRef.current = false;
    retentionDeadlineRef.current = 0;
    setSessionRecoveryBlocked(false);
    setSessionRecovering(false);
    pauseSessionWork(true);
    setAuthRevision(value => value + 1);
    const storedMember = localStorage.getItem('agcas_member');
    if (storedMember) {
      const member = stripTrustedMemberProjections(JSON.parse(storedMember));
      setMemberInfo(member);
      

      
      console.log('[Layout] memberInfo reloaded from sessionStorage:', member);
    }
  };

  const checkedOrganizationId = useRef(null);
  const fetchOrganizationInfo = async (orgId, forceRefresh = false) => {
    if (!orgId) return;
    
    // Check if cached organization matches the requested orgId (skip if force refresh)
    if (!forceRefresh) {
      const cachedOrg = localStorage.getItem('agcas_organization');
      if (cachedOrg) {
        try {
          const parsed = JSON.parse(cachedOrg);
          // Validate that cached org matches the member's organization
          if (parsed.id === orgId) {
            if (!organizationInfo || organizationInfo.id !== parsed.id) {
              setOrganizationInfo(parsed);
            }
            // Shown at once, then checked once per page load: it may have been renamed.
            if (checkedOrganizationId.current === orgId) return;
          } else {
            // Cached org doesn't match member's org - clear it
            console.log('[Layout] Cached organization mismatch, clearing cache');
            localStorage.removeItem('agcas_organization');
          }
        } catch (e) {
          console.warn('Failed to parse cached organization, ignoring cache:', e);
          localStorage.removeItem('agcas_organization');
        }
      }
    }

    checkedOrganizationId.current = orgId;
    try {
      console.log('[Layout] Fetching organization from API (forceRefresh:', forceRefresh, ')');
      const orgs = await base44.entities.Organization.list({ filter: { id: orgId } });
      const org = orgs && orgs.length > 0 ? orgs[0] : null;

      if (org) {
        localStorage.setItem('agcas_organization', JSON.stringify(org));
        setOrganizationInfo(org);
        console.log('[Layout] Fetched and cached organization:', org.name, 'balances:', org.program_ticket_balances);
      } else {
        console.warn('Organization not found for id:', orgId);
      }
    } catch (error) {
      console.error('Unexpected error fetching organization:', error);
    }
  };

  // isAdmin context update removed - access control now uses isFeatureExcluded() exclusively

  // Update context with isFeatureExcluded function when memberInfo or memberRole changes
  // Uses the new hierarchical role visibility system
  useEffect(() => {
    const isFeatureExcludedFn = (featureId) => {
      if (!memberInfo || !featureId) return false;
      if (roleStatus !== 'ready') return true;
      // Group admins always get Support access (see local isFeatureExcluded).
      if (isCurrentMemberGroupAdmin && migrateLegacyFeatureId(featureId) === 'support.help') {
        return false;
      }
      const roleExclusions = memberRole?.excluded_features || [];
      const memberExclusions = memberInfo.member_excluded_features || [];
      const allExclusions = [...new Set([...roleExclusions, ...memberExclusions])];
      return isResourceExcluded(allExclusions, featureId);
    };
    setContextIsFeatureExcluded(isFeatureExcludedFn);
  }, [memberInfo, memberRole, roleStatus, isCurrentMemberGroupAdmin, setContextIsFeatureExcluded, isResourceExcluded]);

  // Update context with reloadMemberInfo function
  const latestReloadMemberInfo = useRef(reloadMemberInfo);
  latestReloadMemberInfo.current = reloadMemberInfo;
  useEffect(() => {
    setContextReloadMemberInfo(options => latestReloadMemberInfo.current(options));
  }, [setContextReloadMemberInfo]);

  // Update context with refreshOrganizationInfo function
  useEffect(() => {
    const refreshFn = () => {
      if (memberInfo && !memberInfo.is_team_member) {
        // Force refresh to bypass cache and get latest data from API
        fetchOrganizationInfo(memberInfo.organization_id, true);
      }
    };
    setContextRefreshOrganizationInfo(refreshFn);
  }, [memberInfo, setContextRefreshOrganizationInfo]);

  useEffect(() => {
    // Reset the per-session guard whenever the signed-in member changes so a new
    // login (or account switch) can show the popup again.
    setInboxPopupOpen(false);
    setAlertSaveError(null);
  }, [memberInfo?.id, memberInfo?.tenant_id, alertPreferences.data?.login_key, sessionValidated]);

  useEffect(() => {
    if (!sessionValidated || location.pathname.toLowerCase() === '/inbox'
      || alertPreferences.data?.acknowledged || alertPreferences.data?.always_hide
      || alertPreferences.data?.hide_until_login) {
      setInboxPopupOpen(false);
      return;
    }
    // Wait until auth is resolved and the member can actually reach the inbox.
    if (!authResolved || !hasInboxAccess || !alertPreferences.ready
      || alertPreferences.saving || alertPreferences.data?.always_hide
      || alertPreferences.data?.hide_until_login
      || location.pathname.toLowerCase() === '/inbox') return;
    const memberId = memberInfo?.id;
    if (!memberId) return;
    // Legacy browser watermarks are deliberately no longer consulted.
    if (!inboxUnreadSummary.unreadCount) return;
    setInboxPopupOpen(true);
  }, [authResolved, sessionValidated, hasInboxAccess, memberInfo?.id, inboxUnreadSummary,
    alertPreferences.ready, alertPreferences.saving, alertPreferences.data, location.pathname]);

  // Check if page is truly public (not hybrid with member logged in)
  const isPublicPage = () => {
    if (inPlaceLoginShell.current?.path === location.pathname) {
      return inPlaceLoginShell.current.public;
    }
    // If a dynamic page signals it should use public layout, respect that
    if (forcePublicLayout) {
      return true;
    }
    
    // Get dynamic visibility for the current page
    const visibility = getPageVisibility(currentPageName);
    
    if (visibility === 'public') {
      return true;
    }
    
    // For hybrid pages, check if member is logged in
    if (visibility === 'hybrid') {
      const storedMember = localStorage.getItem('agcas_member');
      return !storedMember; // Public if no member logged in
    }
    
    return false;
  };

  // Account switches/logout in another tab invalidate the in-memory projection
  // immediately, even if an earlier /auth/me response has not settled yet.
  useEffect(() => {
    const onStorage = (event) => {
      if (event.key !== null && event.key !== 'agcas_member') return;
      if (event.key === 'agcas_member' && event.oldValue && event.newValue) {
        try {
          const previous = JSON.parse(event.oldValue);
          const next = JSON.parse(event.newValue);
          if (previous.id === next.id && previous.tenant_id === next.tenant_id
            && previous.organization_id === next.organization_id
            && previous.role_id === next.role_id) return;
        } catch { /* Malformed storage cannot retain a validated viewer. */ }
      }
      authGenerationRef.current += 1;
      invalidateViewerSessionRequest(viewerSessionScope);
      setSessionValidated(false);
      setAuthResolved(false);
      setSessionValidatedAt(0);
      routineRevalidationRef.current = false;
      routineRevalidationInFlightRef.current = false;
      retentionDeadlineRef.current = 0;
      setSessionRecoveryBlocked(false);
      setSessionRecovering(false);
      pauseSessionWork(true);
      setAuthRevision(value => value + 1);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [setSessionValidated, setAuthResolved, viewerSessionScope, pauseSessionWork]);

  useEffect(() => {
    const lease = createViewerRequestLease(authGenerationRef);
    const isCancelled = () => !lease.isCurrent();
    const isRoutineRevalidation = routineRevalidationRef.current;
    let sessionRequest = !isRoutineRevalidation || viewerSessionCanRecover()
      ? acquireViewerSessionRequest(viewerSessionScope) : null;
    routineRevalidationRef.current = false;
    let retentionTimeout;
    const blockRecovery = () => {
      if (isCancelled()) return;
      setSessionRecoveryBlocked(true);
      pauseSessionWork(true);
      setSessionError(new Error('Unable to verify your session. Unsaved changes remain in this tab; reconnect or retry.'));
    };
    if (isRoutineRevalidation) {
      const remaining = retentionDeadlineRef.current - Date.now();
      if (remaining <= 0) blockRecovery();
      else retentionTimeout = setTimeout(blockRecovery, remaining);
    }

    // Check server session first for multi-tab persistence
    const checkServerSession = async () => {
      let timeout;
      try {
        let attempt = 0;
        const readSession = async isAttemptCurrent => {
          if (attempt++) {
            sessionRequest?.cancel();
            invalidateViewerSessionRequest(viewerSessionScope);
            sessionRequest = acquireViewerSessionRequest(viewerSessionScope);
          }
          if (!sessionRequest) sessionRequest = acquireViewerSessionRequest(viewerSessionScope);
          const result = await sessionRequest.promise;
          if (!isAttemptCurrent()) throw new Error('Session validation timed out.');
          if (!result.response.ok && result.response.status !== 401 && result.response.status !== 403) {
            const error = new Error(`Session validation failed (${result.response.status}).`);
            error.status = result.response.status;
            throw error;
          }
          if (result.response.ok && result.member?.id) {
            // A different identity cannot keep the old page while its role loads.
            if (memberInfo && (memberInfo.id !== result.member.id
              || memberInfo.tenant_id !== result.member.tenant_id
              || memberInfo.role_id !== result.member.role_id
              || memberInfo.organization_id !== result.member.organization_id)) {
              setSessionValidated(false);
              setContextMemberInfo(null);
              pauseSessionWork(true);
            }
            result.refreshedSessionRole = await resolveRoutineSessionRole(
              result.member, fetchViewerSessionRole, 2500,
            );
          }
          if (!isAttemptCurrent()) throw new Error('Session validation timed out.');
          return result;
        };
        const recovery = isRoutineRevalidation ? await recoverViewerSession({
          request: readSession,
          isCurrent: () => !isCancelled(),
          retentionDeadline: retentionDeadlineRef.current,
          onTransient: () => {
            sessionRequest?.cancel();
            invalidateViewerSessionRequest(viewerSessionScope);
            pauseSessionWork(true);
            setSessionRecovering(true);
          },
          onDeadline: blockRecovery,
        }) : null;
        if (recovery?.cancelled) return { cancelled: true };
        if (recovery?.error) return {
          valid: false, serverResponded: !!recovery.authoritative,
        };
        const { response, member, refreshedSessionRole: routineRole } = recovery?.value || await Promise.race([
          sessionRequest.promise,
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(new Error('Session validation timed out.')), 10000);
          }),
        ]);
        if (isCancelled()) return { valid: false, serverResponded: false, cancelled: true };
        if (response.ok) {
          // API returns member directly (not wrapped in data.member)
          if (member && member.id) {
            console.log('[Layout] Server session found:', member.email);
            // Sync server session to sessionStorage for backwards compatibility
            const sessionExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
            const memberData = {
              ...stripTrustedMemberProjections(member),
              sessionExpiry,
            };
            const refreshedSessionRole = isRoutineRevalidation
              ? routineRole
              : member.sessionRole;
            if (isCancelled()) return { valid: false, serverResponded: false, cancelled: true };
            localStorage.setItem('agcas_member', JSON.stringify(memberData));
            const comparableMember = { ...memberData };
            const comparableCurrentMember = memberInfo ? { ...memberInfo } : null;
            delete comparableMember.sessionExpiry;
            if (comparableCurrentMember) delete comparableCurrentMember.sessionExpiry;
            const unchangedMember = isRoutineRevalidation
              && JSON.stringify(comparableCurrentMember) === JSON.stringify(comparableMember);
            // Publishing a fresh but identical member object repaints page-owned
            // Canvas content and discards live input state. Authoritative member
            // changes still commit normally.
            if (!unchangedMember) {
              setMemberInfo(memberData);
              setContextMemberInfo(memberData);
            }
            const nextCanvasSnapshot = member.canvasMemberSnapshot || null;
            setCanvasMemberSnapshot(current => (
              isRoutineRevalidation
                && JSON.stringify(current) === JSON.stringify(nextCanvasSnapshot)
                ? current
                : nextCanvasSnapshot
            ));
            const nextRoleSnapshot = normalizeSessionRoleSnapshot(
              refreshedSessionRole,
              memberData,
              createSessionRoleKey(viewerSessionScope),
            );
            const comparableRoleSnapshot = snapshot => {
              if (!snapshot) return null;
              const { session_key: _sessionKey, ...projection } = snapshot;
              return projection;
            };
            const unchangedRole = isRoutineRevalidation
              && sessionRoleSnapshot?.status === 'ready'
              && nextRoleSnapshot?.status === 'ready'
              && JSON.stringify(comparableRoleSnapshot(sessionRoleSnapshot))
                === JSON.stringify(comparableRoleSnapshot(nextRoleSnapshot));
            if (!unchangedRole) setSessionRoleSnapshot(nextRoleSnapshot);
            // SECURITY: Mark session as validated - this enables authenticated API access
            setSessionValidated(true);
            setSessionValidatedAt(Date.now());
            retentionDeadlineRef.current = 0;
            clearTimeout(retentionTimeout);
            setSessionRecoveryBlocked(false);
            pauseSessionWork(false);
            
            // Fetch organization info for regular members
            if (member.organization_id && !member.is_team_member) {
              fetchOrganizationInfo(member.organization_id);
            } else {
              localStorage.removeItem('agcas_organization');
              setOrganizationInfo(null);
            }
            return { valid: true, serverResponded: true }; // Session is valid
          } else {
            // Server explicitly returned null - member no longer exists or is disabled
            // This is different from a network error - the server is telling us the session is invalid
            console.log('[Layout] Server returned null for /api/auth/me - member deleted or disabled');
            return { valid: false, serverResponded: true };
          }
        }
        // SECURITY: 401/403 means server said session is invalid - treat as serverResponded: true
        // This ensures stale localStorage data gets cleared for unauthorized sessions
        if (response.status === 401 || response.status === 403) {
          console.log('[Layout] Server returned', response.status, '- session is invalid');
          return { valid: false, serverResponded: true };
        }
        return { valid: false, serverResponded: false }; // Other server errors (500, network issues)
      } catch (error) {
        if (isCancelled()) return { valid: false, serverResponded: false, cancelled: true };
        console.error('[Layout] Server session could not be verified:', error);
        return { valid: false, serverResponded: false };
      } finally {
        clearTimeout(timeout);
      }
    };

    const handleAuth = async () => {
      // Every layout needs validated viewer state for audience-targeted content.
      // Cold checks and explicit invalidations block immediately. A routine
      // bounded refresh retains the last verified identity and permissions
      // until the server provides an authoritative outcome.
      if (!isRoutineRevalidation) {
        setAuthResolved(false);
        setSessionValidated(false);
      } else if (!viewerSessionCanRecover()) {
        pauseSessionWork(true);
        setSessionRecovering(true);
      }
      setSessionError(null);

      // Try server session first (for password-based auth with cross-tab persistence)
      const sessionResult = await checkServerSession();
      if (isCancelled() || sessionResult.cancelled) return;
      // Session validation is independent of route metadata. Redirect decisions
      // below are made by a separate effect only after visibility has resolved.
      setSessionError(!sessionResult.valid && !sessionResult.serverResponded
        ? new Error(isRoutineRevalidation
          ? 'Unable to verify your session. Unsaved changes remain in this tab; reconnect or retry.'
          : 'Unable to verify your session. Please try again.')
        : null);
      if (!sessionResult.valid) {
        // A transport failure is not proof of logout, but cached authorization
        // may not be extended indefinitely. Close readiness after the bounded
        // attempt while retaining identity data so retry remains recoverable.
        if (sessionResult.serverResponded || !isRoutineRevalidation) {
          setMemberInfo(null);
          setOrganizationInfo(null);
          setContextMemberInfo(null);
        }
        // A retained same-identity page must not observe a guest transition:
        // Canvas renderers would tear down live form/iframe state. Its view
        // projection stays validated, but the fetch gate forbids new work.
        if (sessionResult.serverResponded || !isRoutineRevalidation) setSessionValidated(false);
        pauseSessionWork(viewerSessionFailureRetainsWorkPause(
          isRoutineRevalidation, sessionResult.serverResponded,
        ));
        if (sessionResult.serverResponded) {
          retentionDeadlineRef.current = 0;
          clearTimeout(retentionTimeout);
          setSessionRecoveryBlocked(false);
          localStorage.removeItem('agcas_member');
          localStorage.removeItem('agcas_organization');
          clearInboxPopupSessionFlags();
        }
      }
      setAuthResolved(true);
      routineRevalidationInFlightRef.current = false;
      setSessionRecovering(false);
    };

    handleAuth();
    return () => {
      lease.cancel();
      sessionRequest?.cancel();
      clearTimeout(retentionTimeout);
    };
  }, [authRevision, viewerSessionScope]); // Routes and visibility metadata are not session boundaries.

  // Elapsed time, focus and connectivity are not authentication boundaries.
  // Keep validated controls mounted until explicit invalidation or a protected
  // API response establishes loss of session authority. Server checks still
  // run for every protected operation; this does not extend session lifetime.

  useEffect(() => {
    if (!authResolved || sessionValidated || sessionError
      || !visibilitySettingsFetched || visibilitySettingsError) return;
    const visibility = getPageVisibility(currentPageName);
    if (visibility !== 'hybrid' && visibility !== 'public') {
      // Preserve the full deep link (query and hash); LoginForm validates it.
      const returnTo = `${location.pathname}${location.search}${location.hash}`;
      window.location.href = `/login?returnTo=${encodeURIComponent(returnTo)}`;
    }
  }, [authResolved, sessionValidated, sessionError, visibilitySettingsFetched,
    visibilitySettingsError, pageVisibilitySettings, location.pathname, location.search,
    location.hash, currentPageName]);


  // Update last_activity on navigation (throttled to once every 10 minutes)
  useEffect(() => {
    const updateLastActivity = async () => {
      if (!memberInfo?.email || isPublicPage()) return;
    
      const now = Date.now();
      const tenMinutes = 10 * 60 * 1000;
    
      // Throttle: only update once every 10 minutes
      if (lastActivityUpdateRef.current && (now - lastActivityUpdateRef.current) < tenMinutes) {
        return;
      }
    
      try {
        // Find member by email using base44 client
        const members = await base44.entities.Member.list({ filter: { email: memberInfo.email } });
        const member = members && members.length > 0 ? members[0] : null;
    
        if (!member) {
          console.warn('Member not found for email:', memberInfo.email);
          return;
        }
    
        // Update last_activity timestamp using base44 client
        await base44.entities.Member.update(member.id, {
          last_activity: new Date().toISOString()
        });
    
        // Update throttling ref
        lastActivityUpdateRef.current = now;
      } catch (error) {
        console.error('Unexpected error updating last_activity:', error);
      }
    };
    
    updateLastActivity();
  }, [location.pathname, memberInfo?.email]);

  // Check if current page is excluded and redirect if needed
  // Note: Admin page access is now controlled via feature exclusions in isCurrentPageExcluded()
  // Each admin page has a mapped featureId (e.g., page_admin_RoleManagement) that is checked
  useEffect(() => {
    // This tenant-specific report depends on branding as well as the verified
    // session role. A pending fail-closed permission result is not a denial:
    // cached member/role objects may exist before either authority is ready.
    if (currentPageName === 'NMCMembershipReport'
      && (tenantBranding.loading || !authResolved
        || (sessionValidated && roleStatus === 'loading'))) return;
    if (!isPublicPage() && memberInfo && memberRole) {
      // Use role's default landing page or fallback to Preferences
      const fallbackPage = memberRole?.default_landing_page || 'Preferences';
      
      // Prevent redirect loop: don't redirect if we're already on the fallback page
      if (currentPageName === fallbackPage) {
        return;
      }

      // The Support page has a group-admin grant path (isCurrentMemberGroupAdmin).
      // That status comes from an async query; until it has resolved, don't
      // redirect away from the Support page or we'd bounce a valid group admin
      // before their assignments load. Wait for the query to settle first.
      const currentPageFeatureId =
        pageToFeatureIdMap[currentPageName] || `page_${currentPageName}`;
      const isSupportPage = migrateLegacyFeatureId(currentPageFeatureId) === 'support.help';
      if (isSupportPage && memberInfo.id && !groupAssignmentsFetched) {
        return;
      }
      const customObjectId = getCustomObjectIdFromPortalPath(location.pathname);
      if (customObjectId && !viewableCustomObjectsFetched) {
        return;
      }
      
      // Check if page is excluded by role/member settings (covers both user and admin pages)
      if (isCurrentPageExcluded()) {
        window.location.href = createPageUrl(fallbackPage);
      }
    }
  }, [
    currentPageName,
    memberInfo,
    memberRole,
    isCurrentMemberGroupAdmin,
    groupAssignmentsFetched,
    location.pathname,
    viewableCustomObjectsFetched,
    viewableCustomObjectIds,
    tenantBranding.loading,
    authResolved,
    sessionValidated,
    roleStatus,
    isFeatureExcluded,
  ]);

  // Save sidebar scroll position to sessionStorage on scroll
  React.useEffect(() => {
    const sidebar = sidebarContentRef.current;
    if (sidebar) {
      // Save scroll position on scroll
      const handleScroll = () => {
        sessionStorage.setItem('agcas_sidebar_scroll', sidebar.scrollTop.toString());
      };
      sidebar.addEventListener('scroll', handleScroll);
      
      return () => {
        sidebar.removeEventListener('scroll', handleScroll);
      };
    }
  }, []);

  // Restore scroll position after SidebarContent mounts (only once on initial mount)
  React.useEffect(() => {
    const sidebar = sidebarContentRef.current;
    if (sidebar) {
      const savedPosition = sessionStorage.getItem('agcas_sidebar_scroll');
      if (savedPosition) {
        // Use setTimeout to ensure this runs after the mount is complete
        setTimeout(() => {
          sidebar.scrollTop = parseFloat(savedPosition);
        }, 0);
      }
    }
  }, []);

  // Scroll main content to top on navigation only
  useEffect(() => {
    if (mainContentRef.current) {
      mainContentRef.current.scrollTo(0, 0);
    }
  }, [location.pathname]);

  const handleLogout = async () => {
    authGenerationRef.current += 1;
    invalidateViewerSessionRequest(viewerSessionScope);
    setSessionValidated(false);
    setAuthResolved(false);
    setSessionValidatedAt(0);
    routineRevalidationRef.current = false;
    routineRevalidationInFlightRef.current = false;
    retentionDeadlineRef.current = 0;
    setSessionRecoveryBlocked(false);
    setSessionRecovering(false);
    pauseSessionWork(true);
    try {
      // Clear server session first
      await fetch('/api/auth/logout', { 
        method: 'POST', 
        credentials: 'include' 
      });
    } catch (error) {
      console.log('[Layout] Server logout error (may not have server session):', error);
    }
    // Always clear local storage
    localStorage.removeItem('agcas_member');
    localStorage.removeItem('agcas_organization');
    clearInboxPopupSessionFlags();
    setMemberInfo(null);
    setOrganizationInfo(null);
    setContextMemberInfo(null);
    pauseSessionWork(false);
    window.location.href = createPageUrl('Home');
  };

  // Icon mapping object - must be defined before useMemo hooks that depend on it
  const iconMap = {
    Menu, Calendar, CreditCard, Ticket, Wallet, ShoppingCart, History, Sparkles, FileText, 
    Briefcase, Settings, BookOpen, Building, HelpCircle, Users, Shield, BarChart3, FileEdit, 
    AtSign, FolderTree, Trophy, MousePointer2, Mail, Download, Newspaper, PenLine, Home, Globe, 
    Folder, Image, MessageSquare, Bell, Star, Heart, Eye, Link: LinkIcon, ExternalLink, Tag, Award, 
    Bookmark, Clock, Search, Phone, MapPin, Video, Music, Camera, Mic, Headphones, Tv, Radio, Rss, 
    Share2, Gift, Zap, Target, Flag, Layers, Grid, List, Layout: LayoutIcon, Monitor, Smartphone, 
    Tablet, Laptop, Server, Database, Cloud, Lock, Key, UserCheck, UserPlus, UserMinus, Users2, 
    MessageCircle, Send, Inbox, Archive, Navigation, GraduationCap
  };

  // Build navigation structure from dynamic items
  // Defined as a stable function for use in useMemo
  const buildNavigationFromDB = (section) => {
    const items = dynamicNavItems.filter(item => item.is_active && item.section === section);
    const topLevelItems = items.filter(item => !item.parent_id);
    
    // Helper to detect article-related URLs
    const isArticleUrl = (url) => {
      if (!url) return false;
      const lower = url.toLowerCase();
      return lower === 'articles' || lower === 'myarticles' || 
             lower.includes('article') || lower.includes('blog');
    };
    
    // Helper to detect the members-list URL (so tenant terminology can rename it)
    const isMembersListUrl = (url) => {
      if (!url) return false;
      const lower = url.toLowerCase().replace(/^\//, '');
      return lower === 'members' || lower === 'memberslist';
    };
    
    // Helper to get or generate feature_id for a menu item
    // This ensures filtering works even if feature_id wasn't set in the database
    const getFeatureId = (item, itemSection) => {
      const salesPermission = item.link_type !== 'external'
        ? getSalesPortalPermission(item.url, isFeatureExcluded, quoteNaming) : null;
      if (salesPermission) return salesPermission;
      if (isNmcReportDestination(item)) return NMC_REPORT_FEATURE;
      const customObjectId = item.link_type !== 'external'
        ? getCustomObjectIdFromPortalListUrl(item.url)
        : null;
      if (customObjectId) {
        return getCustomObjectPortalRoleAccessId(customObjectId);
      }
      // CPD points has a canonical permission. Apply it to legacy and newly
      // saved menu records even when they still contain an old page_* ID.
      const normalizedUrl = String(item.url || '').replace(/^\/+|\/+$/g, '').toLowerCase();
      if (item.link_type !== 'external' && normalizedUrl === 'cpdpoints') {
        return 'cpd.member_cpd';
      }
      // This report contains tenant-wide member activity. Its destination
      // permission is mandatory even when a customised menu record carries a
      // stale or unrelated feature_id.
      if (item.link_type !== 'external' && normalizedUrl === 'organisationengagementreport') {
        return 'reports.org-engagement';
      }
      // If feature_id is already set, use it
      if (item.feature_id) {
        return item.feature_id;
      }
      if (item.link_type === 'external') {
        return getPortalMenuFallbackFeatureId({ ...item, section: itemSection });
      }
      // Generate feature_id from URL or title
      if (item.url) {
        // For admin section, use page_admin_* pattern; for user, use page_* pattern
        return itemSection === 'admin' 
          ? `page_admin_${item.url}` 
          : `page_${item.url}`;
      }
      // For parent menus without URL, use title
      if (item.title) {
        const titleKey = item.title.replace(/\s+/g, '');
        return itemSection === 'admin'
          ? `page_admin_${titleKey}`
          : `page_${titleKey}`;
      }
      return null;
    };
    
    return topLevelItems.sort((a, b) => a.display_order - b.display_order).map(parent => {
      // Find children - look in ALL items, not just section-filtered ones
      const children = dynamicNavItems.filter(child => 
        child.is_active && child.parent_id === parent.id
      );
      
      const IconComponent = iconMap[parent.icon] || Menu;
      // Only mark parent as article section if the PARENT ITSELF has an article URL
      // Children having article URLs should NOT cause the parent title to be renamed
      const parentDestination = resolvePortalMenuDestination(parent, createPageUrl);
      const isArticleSection = !parentDestination.isExternal && isArticleUrl(parent.url);
      
      if (children.length > 0) {
        return {
          title: parent.title,
          icon: IconComponent,
          featureId: getFeatureId(parent, section),
          isDynamicArticleSection: isArticleSection,
          subItems: children.sort((a, b) => a.display_order - b.display_order).map(child => {
            const childDestination = resolvePortalMenuDestination(child, createPageUrl);
            return {
              title: child.title,
              ...childDestination,
              featureId: getFeatureId(child, section),
              subheading: subheadingFor(parent.feature_id, child.url),
              isDynamicMyArticles: !childDestination.isExternal && child.url?.toLowerCase() === 'myarticles',
              isDynamicArticles: !childDestination.isExternal && child.url?.toLowerCase() === 'articles',
              isDynamicMembersList: !childDestination.isExternal && isMembersListUrl(child.url)
            };
          })
        };
      } else {
        return {
          title: parent.title,
          ...parentDestination,
          icon: IconComponent,
          featureId: getFeatureId(parent, section),
          isDynamicArticles: !parentDestination.isExternal && parent.url?.toLowerCase() === 'articles',
          isDynamicMyArticles: !parentDestination.isExternal && parent.url?.toLowerCase() === 'myarticles',
          isDynamicMembersList: !parentDestination.isExternal && isMembersListUrl(parent.url)
        };
      }
    });
  };

  // Apply tenant member terminology to nav items pointing at the members list
  // (title + URL). No-op for default tenants (isCustomMemberTerm === false).
  const applyMemberTerminology = (items) => {
    if (!isCustomMemberTerm) return items;
    return items.map(item => {
      const processedItem = { ...item };
      if (item.isDynamicMembersList) {
        processedItem.url = getMemberListUrl();
        if (item.title === 'Members') processedItem.title = memberLabelPlural;
      }
      if (item.subItems) {
        processedItem.subItems = item.subItems.map(subItem => {
          if (!subItem.isDynamicMembersList) return subItem;
          return {
            ...subItem,
            url: getMemberListUrl(),
            title: subItem.title === 'Members' ? memberLabelPlural : subItem.title
          };
        });
      }
      return processedItem;
    });
  };

  // Memoized navigation items with dynamic article URLs applied
  // CRITICAL: Must deep clone AND apply URL transformations in the SAME memoization
  // This prevents any mutation of cached clones when isCustomSlug changes
  const navigationItemsSource = useMemo(() => {
    // Get base items (from DB or hardcoded)
    const baseItems = dynamicNavItems.length > 0 
      ? buildNavigationFromDB('user')
      : navigationItems;
    
    // Deep clone with icons preserved - NEVER mutate originals
    const clonedItems = decorateSalesMenu(applyMemberTerminology(baseItems.map(item => ({
      ...item,
      icon: item.icon,
      subItems: item.subItems ? item.subItems.map(sub => ({ ...sub })) : undefined
    }))), quoteNaming, { authored: dynamicNavItems.length > 0 });
    // Authored menus get the companion destination beside My Tickets too.
    const addWaitingListCompanion = items => items.flatMap(item => {
      const next = item.subItems ? { ...item, subItems: addWaitingListCompanion(item.subItems) } : item;
      const isTickets = /\/mytickets\/?(?:\?.*)?$/i.test(item.url || '');
      return isTickets && !items.some(sibling => /\/waitinglist\/?$/i.test(sibling.url || ''))
        ? [next, { title: isNavV2(dynamicNavItems) ? 'My waiting lists' : 'My Waiting Lists', url: '/waitingList', icon: Clock, featureId: 'page_MyTickets' }]
        : [next];
    });
    const withWaitingLists = addWaitingListCompanion(clonedItems);
    
    // When NOT using custom slug, return cloned items with original createPageUrl() URLs
    if (!isCustomSlug) {
      return withWaitingLists;
    }
    
    // Apply dynamic URLs only when custom slug is confirmed
    return withWaitingLists.map(item => {
      const processedItem = { ...item };
      
      if (item.isDynamicArticleSection && articleDisplayName) {
        processedItem.title = articleDisplayName;
      }
      
      if (item.isDynamicArticles) {
        processedItem.url = getArticleListUrl();
        if (articleDisplayName) processedItem.title = articleDisplayName;
      }
      if (item.isDynamicMyArticles) {
        processedItem.url = getMyArticlesUrl();
        if (articleDisplayName) processedItem.title = `My ${articleDisplayName}`;
      }
      
      if (item.subItems) {
        processedItem.subItems = item.subItems.map(subItem => {
          const processedSubItem = { ...subItem };
          if (subItem.isDynamicMyArticles) {
            processedSubItem.url = getMyArticlesUrl();
            if (articleDisplayName) processedSubItem.title = `My ${articleDisplayName}`;
          }
          if (subItem.isDynamicArticles) {
            processedSubItem.url = getArticleListUrl();
            if (articleDisplayName) processedSubItem.title = articleDisplayName;
          }
          return processedSubItem;
        });
      }
      
      return processedItem;
    });
  }, [dynamicNavItems, isCustomSlug, articleDisplayName, urlSlug, getArticleListUrl, getMyArticlesUrl, isCustomMemberTerm, memberLabelPlural, getMemberListUrl, isFeatureExcluded, quoteNaming.singular, quoteNaming.plural, quoteNaming.slug]);
  
  const adminNavigationItemsSource = useMemo(() => {
    // Get base items (from DB or hardcoded)
    const baseItems = dynamicNavItems.length > 0 
      ? buildNavigationFromDB('admin')
      : adminNavigationItems;
    
    // Deep clone with icons preserved - NEVER mutate originals
    const clonedItems = decorateSalesMenu(applyMemberTerminology(baseItems.map(item => ({
      ...item,
      icon: item.icon,
      subItems: item.subItems ? item.subItems.map(sub => ({ ...sub })) : undefined
    }))), quoteNaming, { authored: dynamicNavItems.length > 0 });
    
    // When NOT using custom slug, return cloned items with original createPageUrl() URLs
    if (!isCustomSlug) {
      return clonedItems;
    }
    
    // Apply dynamic URLs only when custom slug is confirmed
    return clonedItems.map(item => {
      const processedItem = { ...item };
      
      if (item.isDynamicArticleSection && articleDisplayName) {
        processedItem.title = articleDisplayName;
      }
      
      if (item.isDynamicArticles) {
        processedItem.url = getArticleListUrl();
        if (articleDisplayName) processedItem.title = articleDisplayName;
      }
      if (item.isDynamicMyArticles) {
        processedItem.url = getMyArticlesUrl();
        if (articleDisplayName) processedItem.title = `My ${articleDisplayName}`;
      }
      
      if (item.subItems) {
        processedItem.subItems = item.subItems.map(subItem => {
          const processedSubItem = { ...subItem };
          if (subItem.isDynamicMyArticles) {
            processedSubItem.url = getMyArticlesUrl();
            if (articleDisplayName) processedSubItem.title = `My ${articleDisplayName}`;
          }
          if (subItem.isDynamicArticles) {
            processedSubItem.url = getArticleListUrl();
            if (articleDisplayName) processedSubItem.title = articleDisplayName;
          }
          return processedSubItem;
        });
      }
      
      return processedItem;
    });
  }, [dynamicNavItems, isCustomSlug, articleDisplayName, urlSlug, getArticleListUrl, getMyArticlesUrl, isCustomMemberTerm, memberLabelPlural, getMemberListUrl, isFeatureExcluded, quoteNaming.singular, quoteNaming.plural, quoteNaming.slug]);

  // New workspaces use the standard tours, so saved menus drop the older editor.
  const { guided: guidedWorkspace } = useGuidedWorkspace({
    enabled: Boolean(authResolved && sessionValidated && memberInfo?.id),
  });

  // Filter navigation items based on member's excluded features
  // Inspect destinations too: a saved custom menu may carry an unrelated grant.
  const canDiscoverReportDestination = (item) => {
    if (!canAccessReportAwareMenuItem(item, { ready: internalReportCatalogReady,
      allowed: internalReportDestinationIds, origin: window.location.origin, isFeatureExcluded })) return false;
    // A custom Sales URL cannot borrow a saved unrelated permission while its
    // tenant naming is unresolved. Fixed destinations remain independently usable.
    if (!item.isExternal && /^\/sales\//i.test(item.url || '')
      && !getSalesPortalPermission(item.url, isFeatureExcluded, quoteNaming)) return false;
    return !isNmcReportDestination(item) || !isFeatureExcluded(NMC_REPORT_FEATURE);
  };
  const filterNavTree = (items) => items.flatMap((item) => {
    // Members never see unavailable areas; administrators see them and get the locked screen.
    if (!packageAccess.isAdmin && !item.isExternal && packageAccess.isLocked(item.url)) return [];
    // An add-on: without it, administrators do not see the entry either.
    if (!item.isExternal && packageAccess.isLocked(item.url) === 'event-funnels') return [];
    if (item.url === createPageUrl("EventsMessaging")) return eventMessagingAvailable ? [item] : [];
    if (!canDiscoverReportDestination(item)) return [];
    if (guidedWorkspace && item.url === createPageUrl("TourManagement")) return [];
    if (!item.subItems) return [item];
    const children = filterNavTree(item.subItems);
    return children.length ? [{ ...item, subItems: children }] : [];
  });
  const filteredNavigationItems = filterNavTree(navigationItemsSource);

  // Filter admin navigation items based purely on feature exclusions
  // Admin section will render if any items remain after filtering (checked in JSX: filteredAdminNavigationItems.length > 0)
  // Guided workspace (new self-serve tenants). Added after filtering so stored
  // navigation menus get the entries too; the server decides who may see it.
  const gettingStarted = useGettingStarted({
    memberId: memberInfo?.id,
    enabled: Boolean(authResolved && sessionValidated && !memberInfo?.isMasquerading
      && (memberInfo?.isAdmin || memberInfo?.hasTenantUserLink)),
    path: location.pathname,
  });
  const filteredAdminNavigationItems = [
    ...(gettingStarted.guide ? [
      { title: 'Getting started', url: '/workspace-guide', icon: Rocket },
      { title: 'Preview member experience', url: '/workspace-guide?preview=1', icon: Eye },
    ] : []),
    ...(isNavV2(dynamicNavItems) && memberInfo?.hasTenantUserLink ? [{
      title: 'Admin dashboard', icon: Grid, isExternal: true,
      url: `https://${platformDomain(window.location.hostname)}/admin/dashboard`,
    }] : []),
    ...filterNavTree(adminNavigationItemsSource),
  ];

  // Standard tours: signed-in people only, never in a member preview, and not
  // for roles with tours switched off.
  const toursEnabled = Boolean(authResolved && sessionValidated && roleStatus === 'ready' && navigationStatus === 'ready'
    && memberInfo?.id && !memberInfo.isMasquerading && memberRole?.show_tours !== false);
  const tourViewer = memberInfo?.id ? `${tenantBranding?.branding?.id}:${memberInfo.id}` : null;

  // The newer menu layout (new workspaces): one side of the menu at a time.
  const navV2 = isNavV2(dynamicNavItems);
  const navStoreKey = navV2 && memberInfo?.id ? `portalNav:${tenantBranding?.branding?.id}:${memberInfo.id}` : null;
  const hasNavSwitch = navV2 && filteredAdminNavigationItems.length > 0;
  const pathNavMode = hasNavSwitch
    ? navModeForPath(filteredNavigationItems, filteredAdminNavigationItems, location) : null;
  const chooseNavMode = (mode) => {
    setNavMode(mode);
    try { if (navStoreKey) localStorage.setItem(navStoreKey, mode); } catch { /* private browsing */ }
  };
  // The last choice, unless this page belongs to the other side (effect order matters).
  useEffect(() => {
    try { setNavMode((navStoreKey && localStorage.getItem(navStoreKey)) || 'member'); } catch { /* private browsing */ }
  }, [navStoreKey]);
  useEffect(() => {
    if (pathNavMode) chooseNavMode(pathNavMode);
  }, [location.pathname, pathNavMode, navStoreKey]);
  // A collapsed sidebar has no switch, so it keeps showing both sides.
  const otherNavSide = (side) => (hasNavSwitch && navMode !== side ? 'hidden group-data-[collapsible=icon]:flex ' : '');

  // Reuse the exact child element across routine validation bookkeeping. This
  // prevents page-owned renderers from repainting unchanged content after a
  // successful idle check while still updating for authoritative data changes.
  const childrenWithProps = useMemo(() => React.Children.map(children, child => {
    if (!React.isValidElement(child)) return child;
    return React.cloneElement(child, {
      memberInfo,
      organizationInfo,
      memberRole,
      // isAdmin removed - access control now uses isFeatureExcluded() exclusively
      refreshOrganizationInfo: () => {
        if (memberInfo && !memberInfo.is_team_member) {
          fetchOrganizationInfo(memberInfo.organization_id);
        }
      },
      isFeatureExcluded,
      reloadMemberInfo,
      hasBanner: !!portalBanner,
    });
  }), [children, memberInfo, organizationInfo, memberRole, isFeatureExcluded, portalBanner]);

  const rendersPublicShell = isPublicPage();
  useLayoutEffect(() => {
    if (visibilitySettingsFetched && !visibilitySettingsError && chromeReady
      && authResolved && sessionValidated && roleStatus === 'ready') {
      confirmPortalShell?.(!rendersPublicShell && !forceBlankLayout);
    }
  }, [confirmPortalShell, chromeReady, authResolved, sessionValidated, roleStatus,
    rendersPublicShell, forceBlankLayout, visibilitySettingsFetched, visibilitySettingsError]);

  // EARLY RETURNS - must come AFTER all hooks to avoid React error #310
  if (authenticationOnly) return <>{children}</>;
  // Wait for visibility settings to load before rendering layout
  if (!visibilitySettingsFetched && !pageOwned) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="animate-pulse text-slate-400">Loading...</div>
      </div>
    );
  }

  // Resolve effective page name for dynamic article routes and public page variants
  // When _DynamicPage is rendering a public page, pass the canonical component name
  // Also handles mapping portal pages to their public equivalents for unauthenticated users
  const getEffectivePageName = () => {
    const isAuthenticated = !!memberInfo;
    
    // Map portal pages to their public equivalents for unauthenticated visitors
    // This ensures public visitors see PublicResources instead of Resources, etc.
    const portalToPublicMap = {
      'Articles': 'PublicArticles', 
      'News': 'PublicNews',
      'Events': 'PublicEvents',
    };
    
    // If user is not authenticated and we're on a page with a public equivalent
    if (!isAuthenticated && portalToPublicMap[currentPageName]) {
      console.log('[Layout] getEffectivePageName: Mapping', currentPageName, 'to', portalToPublicMap[currentPageName], 'for unauthenticated user');
      return portalToPublicMap[currentPageName];
    }
    
    if (currentPageName !== '_DynamicPage') {
      return currentPageName;
    }
    
    // Check if this is a dynamic article route
    if (isCustomSlug && urlSlug) {
      const pathname = location.pathname.toLowerCase();
      const slug = pathname.replace(/^\//, ''); // Remove leading slash
      
      if (slug === publicSlug?.toLowerCase()) {
        return 'PublicArticles';
      }
      if (slug === urlSlug?.toLowerCase()) {
        return isAuthenticated ? 'Articles' : 'PublicArticles';
      }
      if (slug === viewSlug?.toLowerCase()) {
        return 'ArticleView';
      }
      if (slug === mySlug?.toLowerCase()) {
        return 'Articles'; // MyArticles is now integrated into Articles page
      }
      if (slug === editorSlug?.toLowerCase()) {
        return 'ArticleEditor';
      }
    }
    
    return currentPageName;
  };

  // Shared inbox popup element. Rendered in BOTH the portal and hybrid/public
  // layout branches so a logged-in member who lands directly on a hybrid page
  // (Events, Resources, a CMS page, etc.) after login still sees the popup. The
  // Dialog uses a portal, so it can be appended as a sibling of the layout
  // children regardless of chrome. Gated on inbox access; `open` is only ever
  // true for members with access, so guests never see it.
  const inboxUnreadPopupElement = hasInboxAccess ? (
    <>
    <InboxUnreadPopup
      open={inboxPopupOpen && sessionValidated && !!alertPreferences.data
        && !alertPreferences.data?.acknowledged
        && !alertPreferences.data?.always_hide && !alertPreferences.data?.hide_until_login
        && location.pathname.toLowerCase() !== '/inbox'}
      unreadCount={inboxUnreadSummary.unreadCount}
      latestSubject={inboxUnreadSummary.latestSubject}
      onViewMessages={() => handleInboxPopupAction('acknowledged', true)}
      onHideUntilLogin={() => handleInboxPopupAction('hide_until_login')}
      onAlwaysHide={() => handleInboxPopupAction('always_hide')}
      onSoftClose={() => handleInboxPopupAction()}
      saving={alertPreferences.saving}
      error={alertSaveError}
    />
    </>
  ) : null;

  // Render blank layout when forced (e.g., form with blank_layout option)
  const popupPortalTarget = popupPortalTargetForPath(location.pathname);
  const portalPopupElement = popupPortalTarget && !pageOwned && chromeReady
    && authResolved && sessionValidated && !sessionRecovering && !sessionRecoveryBlocked && !sessionError
    && roleStatus === 'ready' && navigationStatus === 'ready' && visibilitySettingsFetched && !visibilitySettingsError
    && memberInfo?.id && !isCurrentPageExcluded() && !isFeatureExcluded(popupPortalTarget.feature)
    && !forceBlankLayout ? <PopupRuntime
      page={{ id: `portal:${popupPortalTarget.key}`, portal_key: popupPortalTarget.key }}
      viewerIdentity={`member:${memberInfo.id}`} /> : null;

  if (forceBlankLayout && !pageOwned) {
    return <>{children}</>;
  }

  // Render public layout for truly public pages
  if (isPublicPage()) {
    const effectivePageName = getEffectivePageName();
    // Keep the public layout and the child position stable while DynamicPage
    // resolves page chrome. Toggling between a hidden div and PublicLayout
    // remounted the form subtree when chromeReady changed, which could reset
    // an iframe/return screen even though the route had not changed.
    const publicVisibility = {};
    if (bareLayoutPages.includes(currentPageName)) {
      return (
        <div style={publicVisibility}>
          <PortalReadiness ready={!visibilitySettingsError} error={visibilitySettingsError} onRetry={retryVisibilitySettings}>
          <BarePublicLayout>
            {children}
            {portalPopupElement}
            {chromeReady && !forceBlankLayout ? inboxUnreadPopupElement : null}
          </BarePublicLayout>
          </PortalReadiness>
        </div>
      );
    }
    return (
      <div style={publicVisibility}>
        <PortalReadiness ready={!visibilitySettingsError} error={visibilitySettingsError} onRetry={retryVisibilitySettings}>
        <PublicLayout currentPageName={effectivePageName}>
          {children}
          {portalPopupElement}
          {chromeReady && !forceBlankLayout ? inboxUnreadPopupElement : null}
        </PublicLayout>
        </PortalReadiness>
      </div>
    );
  }

  return (
    <PortalReadiness
      ready={!visibilitySettingsError && authResolved && sessionValidated && !sessionRecoveryBlocked}
      error={visibilitySettingsError || sessionError}
      onRetry={visibilitySettingsError ? retryVisibilitySettings
        : retentionDeadlineRef.current ? revalidateViewerSession : retrySessionRoleValidation}
      recovering={sessionRecovering}
      offline={window.navigator.onLine === false}
      retryLabel="Retry"
    >
    <div style={{
      fontFamily: portalRootFont,
    }}>
      {/* Base font (Poppins) always loaded below; the tenant's installed google
          fonts are loaded dynamically (Task #2549), falling back to the curated
          set when no tenant resolves. */}
      <InstalledFontsLoader />
      <style>
        {`
          @import url('https://fonts.googleapis.com/css2?family=Poppins:wght@400;600&display=swap');
          ${isBnmsTenant ? `@import url('https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&family=Urbanist:wght@500;600;700;800&display=swap');` : ''}
          ${portalFontImportName ? `@import url('https://fonts.googleapis.com/css2?family=${encodeURIComponent(portalFontImportName).replace(/%20/g, '+')}:wght@400;500;600;700&display=swap');` : ''}

          @font-face {
            font-family: 'Degular Medium';
            src: url('https://teeone.pythonanywhere.com/font-assets/Degular-Medium.woff') format('woff');
            font-weight: 500;
            font-style: normal;
            font-display: block;
          }

          :root {
            --border-radius: ${borderRadiusSetting || '8px'};
          }

          /* Degular Medium for H1 headers */
          h1 {
            font-family: 'Degular Medium', 'Poppins', sans-serif;
          }
          
          /* Apply border radius globally to common UI elements.
             Canvas block content (anything inside a [data-cb] block wrapper in
             the CanvasBuilder editor) is excluded via :not([data-cb] *) so the
             block's own author-configured inline radius survives — the global
             !important rule would otherwise clamp canvas inputs/buttons to
             --border-radius. Public/SSR canvas pages render outside this scope
             and are unaffected. */
          .Card:not([data-cb] *), [class*="Card"]:not([data-cb] *), 
          .card:not([data-cb] *), [class*="card"]:not([data-cb] *),
          button:not(.unstyled):not([data-cb] *),
          input:not([type="checkbox"]):not([type="radio"]):not([data-cb] *),
          textarea:not([data-cb] *),
          select:not([data-cb] *),
          [role="dialog"]:not([data-cb] *),
          [role="menu"]:not([data-cb] *),
          [role="listbox"]:not([data-cb] *),
          .shadow:not([data-cb] *), .shadow-sm:not([data-cb] *), .shadow-md:not([data-cb] *), .shadow-lg:not([data-cb] *) {
            border-radius: var(--border-radius) !important;
          }

          ${portalNavBgCss ? `[data-sidebar="sidebar"] { ${portalNavBgCss} }` : ''}
          ${portalNavHoverCss}
        `}
      </style>

      <SidebarProvider key="main-sidebar-provider">
        <div className="flex h-screen w-full overflow-hidden">
        <Sidebar collapsible="icon" className={`border-r border-slate-200 flex-shrink-0 ${hasPortalNavBg ? '' : 'bg-white'}`} style={hasPortalNavBg ? portalNavBgStyle : undefined}>
            <SidebarHeader className="relative border-b border-slate-200 p-4">
              {/* Edge toggle positioned at sidebar boundary */}
              <div className="absolute top-1/2 -right-3 z-50" style={{ transform: 'translateY(-50%)' }}>
                <SidebarEdgeToggle />
              </div>
              {portalLogoSettings?.logoUrl ? (
                // Custom portal logo
                <a 
                  href={defaultLogoHref} 
                  className="block hover:opacity-80 transition-opacity"
                  style={{ height: `${logoHeightPx}px` }}
                >
                  <img 
                    src={portalLogoSettings.logoUrl} 
                    alt="Portal Logo" 
                    className="h-full w-full object-contain object-left"
                  />
                </a>
              ) : !portalLogoResolved ? (
                // Branding still loading: reserve logo-area height, no platform flash
                <div style={{ height: `${logoHeightPx}px` }} aria-hidden="true" />
              ) : (
                // Fallback branding with isaasi logo and tenant name
                <Link to={defaultLogoHref} className="flex items-center gap-3 hover:opacity-80 transition-opacity">
                  <div className="w-10 h-10 flex items-center justify-center">
                    <img 
                      src="https://qtrypzzcjebvfcihiynt.supabase.co/storage/v1/object/public/base44-prod/public/68efc20f3e0a30fafad6dde7/fe03f7c5e_linked-aa.png"
                      alt="isaasi"
                      className="w-10 h-10 object-contain"
                    />
                  </div>
                  <div>
                    <h2 className="font-bold text-slate-900">{portalLogoSettings?.tenantName || 'Member Portal'}</h2>
                    <p className="text-xs text-slate-500">Member Portal</p>
                  </div>
                </Link>
              )}
            </SidebarHeader>
            
            <SidebarContent ref={sidebarContentRef} className="p-3 group-data-[collapsible=icon]:px-1" data-tour="portal-menu">
              {/* Form Submission Stats Bar - shows for users with FormSubmissions access */}
              {navigationStatus === 'ready' && <SubmissionStatsBar />}

              {/* Task #2363: Member AI Knowledge Assistant launcher, pinned at top of nav */}
              {navigationStatus === 'ready' && renderAiLauncher()}
              
              {/* Only render navigation once role data is loaded */}
              {navigationStatus !== 'ready' ? (
                <NavigationRoleState status={navigationStatus} error={navigationError} onRetry={retryNavigation} />
              ) : (
                <>
              {hasNavSwitch && <PortalNavModeSwitch mode={navMode} onChange={chooseNavMode} />}
              {navV2 && <PortalNavFinder memberItems={filteredNavigationItems} adminItems={filteredAdminNavigationItems} />}
              <ShowMeAroundButton area="portal" viewer={tourViewer} enabled={toursEnabled}
                className="mb-3 w-full shrink-0 justify-start group-data-[collapsible=icon]:hidden" />

              {/* Only show organization info for regular members - hidden when sidebar is collapsed */}
              {memberInfo && !memberInfo.is_team_member && organizationInfo && (
                <SidebarGroup className="group-data-[collapsible=icon]:hidden">
                  <SidebarGroupLabel className="text-xs font-medium text-slate-500 uppercase tracking-wider px-3 py-2" style={portalNavLabelStyle(portalNav)}>
                    Your Account
                  </SidebarGroupLabel>
                  <SidebarGroupContent>
                    <div className="px-3 py-2 space-y-3">
                      {organizationInfo.name && (
                        <div className="text-sm">
                          <span className="text-slate-600 block mb-1" style={portalNavLabelStyle(portalNav)}>Organisation</span>
                          <span className="font-medium text-slate-900" style={portalNavLabelStyle(portalNav)}>{organizationInfo.name}</span>
                        </div>
                      )}
                      {organizationInfo.voucher_balance > 0 && (
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-slate-600" style={portalNavLabelStyle(portalNav)}>Vouchers</span>
                          <span className="font-semibold text-blue-600" style={portalNavLabelStyle(portalNav)}>£{organizationInfo.voucher_balance}</span>
                        </div>
                      )}
                    </div>
                  </SidebarGroupContent>
                </SidebarGroup>
              )}

              {/* Next Event Countdown - show for members with bookings */}
              {memberInfo && !memberInfo.is_team_member && (
                <NextEventCountdown memberEmail={memberInfo.email} />
              )}

              <SidebarGroup className={`${otherNavSide('member')}${memberInfo && !memberInfo.is_team_member && organizationInfo ? "mt-4 group-data-[collapsible=icon]:mt-0" : ""}`}>
                <SidebarGroupLabel className="text-xs font-medium text-slate-500 uppercase tracking-wider px-3 py-2 group-data-[collapsible=icon]:hidden" style={portalNavLabelStyle(portalNav)}>
                  {navV2 ? 'Member' : 'Navigation'}
                </SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {filteredNavigationItems.map((item) => {
                      const Icon = item.icon;
                      // Determine if the current item (or any of its sub-items) is active
                      const isActive = isPortalMenuDestinationActive(item, location)
                        || (item.subItems && item.subItems.some(sub => isPortalMenuDestinationActive(sub, location)));

                      if (item.subItems) {
                        return (
                          <CollapsibleNavItem 
                            key={item.title} 
                            item={item} 
                            location={location} 
                            variant="user"
                            rememberKey={navStoreKey && `${navStoreKey}:member:${item.title}`}
                            hasPendingPOs={hasPendingPOs}
                            navTheme={portalNav}
                          />
                        );
                      } else {
                        // Show pending PO bell only on the Bookings page link
                        const isBookingsPage = item.url?.toLowerCase() === '/bookings';
                        const showPendingPOWarning = hasPendingPOs && isBookingsPage;
                        const isInboxPage = item.url?.toLowerCase() === '/inbox';
                        const showInboxBadge = isInboxPage && inboxUnreadCount > 0;
                        return (
                          <SidebarMenuItem 
                            key={item.title}
                            id={item.title === "Buy Tickets" ? "buy-tickets-menu-item" : undefined}
                          >
                            <SidebarMenuButton 
                              asChild
                              tooltip={item.title}
                              isActive={isActive}
                              style={portalNavItemStyle(portalNav, isActive)}
                              className={`nav-item-themed items-start h-auto min-h-8 group-data-[collapsible=icon]:items-center hover:bg-blue-50 hover:text-blue-700 transition-colors rounded-lg mb-1 ${
                                isActive ? 'bg-blue-50 text-blue-700 font-medium' : ''
                              }`}
                            >
                              <PortalNavLink destination={item}>
                                <Icon className="w-4 h-4 shrink-0 mt-0.5 group-data-[collapsible=icon]:mt-0" style={portalNavIconStyle(portalNav, isActive)} />
                                <span className="group-data-[collapsible=icon]:hidden">{item.title}</span>
                                {showPendingPOWarning && (
                                  <Bell className="w-4 h-4 text-warning animate-pulse group-data-[collapsible=icon]:hidden" data-testid="pending-po-warning-bell" />
                                )}
                                {showInboxBadge && (
                                  <Badge variant="secondary" className="ml-auto group-data-[collapsible=icon]:hidden" data-testid="badge-inbox-unread">
                                    {inboxUnreadCount}
                                  </Badge>
                                )}
                              </PortalNavLink>
                            </SidebarMenuButton>
                          </SidebarMenuItem>
                        );
                      }
                    })}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>

              {/* Admin Section */}
              {filteredAdminNavigationItems.length > 0 && (
                <SidebarGroup className={`${otherNavSide('admin')}mt-4 group-data-[collapsible=icon]:mt-0`}>
                  <SidebarGroupLabel className="text-xs font-medium text-warning uppercase tracking-wider px-3 py-2 group-data-[collapsible=icon]:hidden" style={portalNavLabelStyle(portalNav)}>
                    Administration
                  </SidebarGroupLabel>
                  <SidebarGroupContent>
                    <SidebarMenu>
                      {filteredAdminNavigationItems.map((item) => {
                        const Icon = item.icon;
                        // Determine if the current item (or any of its sub-items) is active
                        const isActive = isPortalMenuDestinationActive(item, location)
                          || (item.subItems && item.subItems.some(sub => isPortalMenuDestinationActive(sub, location)));

                        if (item.subItems) {
                          return (
                            <CollapsibleNavItem 
                              key={item.title} 
                              item={item} 
                              location={location} 
                              variant="admin"
                              rememberKey={navStoreKey && `${navStoreKey}:admin:${item.title}`}
                              navTheme={portalNav}
                            />
                          );
                        } else {
                          return (
                            <SidebarMenuItem key={item.title}>
                                <SidebarMenuButton 
                                  asChild
                                  tooltip={item.title}
                                  isActive={isActive}
                                  style={portalNavItemStyle(portalNav, isActive)}
                                  className={`nav-item-themed items-start h-auto min-h-8 group-data-[collapsible=icon]:items-center hover:bg-warning/10 hover:text-warning transition-colors rounded-lg mb-1 ${
                                    isActive ? 'bg-warning/10 text-warning font-medium' : ''
                                  }`}
                                >
                                  <PortalNavLink destination={item}>
                                    <Icon className="w-4 h-4 shrink-0 mt-0.5 group-data-[collapsible=icon]:mt-0" style={portalNavIconStyle(portalNav, isActive)} />
                                    <span className="group-data-[collapsible=icon]:hidden">{item.title}</span>
                                  </PortalNavLink>
                              </SidebarMenuButton>
                            </SidebarMenuItem>
                          );
                        }
                      })}
                    </SidebarMenu>
                  </SidebarGroupContent>
                  {/* Deployed build version (admins only). Vercel exposes the
                      commit SHA to Vite builds as VITE_VERCEL_GIT_COMMIT_SHA
                      when "Automatically expose System Environment Variables"
                      is enabled; VITE_GIT_COMMIT_SHA is a manual override.
                      Locally neither is set, so it reads "build: dev". */}
                  <p
                    className="px-3 pt-2 pb-1 text-[10px] text-slate-400 group-data-[collapsible=icon]:hidden"
                    data-testid="text-build-version"
                  >
                    build: {String(import.meta.env.VITE_VERCEL_GIT_COMMIT_SHA || import.meta.env.VITE_GIT_COMMIT_SHA || 'dev').slice(0, 7)}
                  </p>
                </SidebarGroup>
              )}
              </>
              )}
            </SidebarContent>

            <SidebarFooter className="border-t border-slate-200 p-4">
              <SidebarFooterContent 
                memberInfo={memberInfo} 
                memberRole={memberRole} 
                handleLogout={handleLogout}
                portalNav={portalNav}
              />
            </SidebarFooter>
          </Sidebar>

          {memberInfo && aiEnabled && !isFeatureExcluded('support.member-ai') && (
            <MemberAiAssistant key={aiIdentityKey} identityKey={aiIdentityKey} config={aiPersona} open={aiAssistantOpen} onOpenChange={setAiAssistantOpen} />
          )}

          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            {/* Mobile Header - only visible on small screens */}
            <header className="md:hidden flex-shrink-0 flex items-center justify-between p-4 border-b border-slate-200 bg-white z-50">
              {portalLogoSettings?.logoUrl ? (
                // Custom portal logo for mobile
                <a 
                  href={defaultLogoHref} 
                  className="flex items-center hover:opacity-80 transition-opacity"
                  style={{ height: `${Math.min(logoHeightPx, 40)}px` }}
                >
                  <img 
                    src={portalLogoSettings.logoUrl} 
                    alt="Portal Logo" 
                    className="h-full max-w-[180px] object-contain object-left"
                  />
                </a>
              ) : !portalLogoResolved ? (
                // Branding still loading: reserve logo-area height, no platform flash
                <div style={{ height: `${Math.min(logoHeightPx, 40)}px` }} aria-hidden="true" />
              ) : (
                // Fallback branding for mobile with isaasi logo and tenant name
                <Link to={defaultLogoHref} className="flex items-center gap-2">
                  <div className="w-8 h-8 flex items-center justify-center">
                    <img 
                      src="https://qtrypzzcjebvfcihiynt.supabase.co/storage/v1/object/public/base44-prod/public/68efc20f3e0a30fafad6dde7/fe03f7c5e_linked-aa.png"
                      alt="isaasi"
                      className="w-8 h-8 object-contain"
                    />
                  </div>
                  <div>
                    <h2 className="font-bold text-slate-900 text-sm">{portalLogoSettings?.tenantName || 'Member Portal'}</h2>
                  </div>
                </Link>
              )}
              <div className="flex shrink-0 items-center gap-1">
                {/* On phones bookmarks live here: a floating tab covers page content. */}
                {memberInfo && memberRole?.show_bookmarks !== false && (
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setBookmarkDrawerOpen(true)}
                    data-testid="button-bookmarks-mobile"
                    aria-label="Open bookmarks"
                  >
                    <Bookmark className="w-5 h-5" />
                  </Button>
                )}
                <ShowMeAroundButton area="portal" viewer={tourViewer} enabled={toursEnabled} iconOnly />
                <Button 
                  variant="ghost" 
                  size="icon"
                  onClick={() => setMobileMenuOpen(true)}
                  data-testid="button-mobile-menu"
                  data-tour="portal-menu-button"
                >
                  <Menu className="w-6 h-6" />
                </Button>
              </div>
            </header>

            {/* Mobile Navigation Sheet */}
            <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
              <SheetContent side="left" className="w-[300px] p-0 flex flex-col" style={hasPortalNavBg ? portalNavBgStyle : undefined}>
                <SheetHeader className="border-b border-slate-200 p-4">
                  {portalLogoSettings?.logoUrl ? (
                    // Custom portal logo in mobile sheet
                    <a 
                      href={defaultLogoHref} 
                      className="block hover:opacity-80 transition-opacity"
                      style={{ height: `${logoHeightPx}px` }}
                      onClick={() => setMobileMenuOpen(false)}
                    >
                      <img 
                        src={portalLogoSettings.logoUrl} 
                        alt="Portal Logo" 
                        className="h-full w-full object-contain object-left"
                      />
                    </a>
                  ) : !portalLogoResolved ? (
                    // Branding still loading: reserve logo-area height, no platform flash
                    <div style={{ height: `${logoHeightPx}px` }} aria-hidden="true" />
                  ) : (
                    // Fallback branding in mobile sheet with isaasi logo and tenant name
                    <SheetTitle className="flex items-center gap-3">
                      <div className="w-10 h-10 flex items-center justify-center">
                        <img 
                          src="https://qtrypzzcjebvfcihiynt.supabase.co/storage/v1/object/public/base44-prod/public/68efc20f3e0a30fafad6dde7/fe03f7c5e_linked-aa.png"
                          alt="isaasi"
                          className="w-10 h-10 object-contain"
                        />
                      </div>
                      <div className="text-left">
                        <div className="font-bold text-slate-900">{portalLogoSettings?.tenantName || 'Member Portal'}</div>
                        <div className="text-xs text-slate-500 font-normal">Member Portal</div>
                      </div>
                    </SheetTitle>
                  )}
                </SheetHeader>
                
                <ScrollArea className="flex-1 p-3">
                  {navigationStatus === 'ready' && renderAiLauncher(true)}
                  {/* Member Info Section */}
                  {memberInfo && !memberInfo.is_team_member && organizationInfo && (
                    <div className="mb-4">
                      <div className="text-xs font-medium text-slate-500 uppercase tracking-wider px-3 py-2" style={portalNavLabelStyle(portalNav)}>
                        Your Account
                      </div>
                      <div className="px-3 py-2 space-y-3">
                        {organizationInfo.name && (
                          <div className="text-sm">
                            <span className="text-slate-600 block mb-1" style={portalNavLabelStyle(portalNav)}>Organisation</span>
                            <span className="font-medium text-slate-900" style={portalNavLabelStyle(portalNav)}>{organizationInfo.name}</span>
                          </div>
                        )}
                        {organizationInfo.voucher_balance > 0 && (
                          <div className="flex items-center justify-between text-sm">
                            <span className="text-slate-600" style={portalNavLabelStyle(portalNav)}>Vouchers</span>
                            <span className="font-semibold text-blue-600" style={portalNavLabelStyle(portalNav)}>£{organizationInfo.voucher_balance}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {navigationStatus !== 'ready' ? (
                    <NavigationRoleState status={navigationStatus} error={navigationError} onRetry={retryNavigation} />
                  ) : (
                    <>
                  {/* Navigation Section */}
                  <div className="mb-4">
                    <div className="text-xs font-medium text-slate-500 uppercase tracking-wider px-3 py-2" style={portalNavLabelStyle(portalNav)}>
                      Navigation
                    </div>
                    <nav className="space-y-1">
                      {filteredNavigationItems.map((item) => {
                        const Icon = item.icon;
                        const isActive = isPortalMenuDestinationActive(item, location)
                          || (item.subItems && item.subItems.some(sub => isPortalMenuDestinationActive(sub, location)));
                        const isBookingsPage = item.url?.toLowerCase() === '/bookings';
                        const showPendingPOWarning = hasPendingPOs && isBookingsPage;
                        const isInboxPage = item.url?.toLowerCase() === '/inbox';
                        const showInboxBadge = isInboxPage && inboxUnreadCount > 0;

                        if (item.subItems) {
                          return (
                            <Collapsible key={item.title} defaultOpen={isActive}>
                              <CollapsibleTrigger style={portalNavItemStyle(portalNav, isActive)} className={`nav-item-themed w-full flex items-start gap-3 px-3 py-2.5 rounded-lg text-sm ${
                                isActive ? 'bg-blue-50 text-blue-700 font-medium' : 'hover:bg-blue-50 hover:text-blue-700'
                              }`}>
                                <Icon className="w-4 h-4 shrink-0 mt-0.5" style={portalNavIconStyle(portalNav, isActive)} />
                                <span className="flex-1 text-left">{item.title}</span>
                                <ChevronRight className="w-4 h-4 shrink-0 mt-0.5 transition-transform group-data-[state=open]:rotate-90" />
                              </CollapsibleTrigger>
                              <CollapsibleContent>
                                <div className="pl-7 space-y-1 mt-1">
                                  {item.subItems.map(subItem => {
                                    const isSubItemActive = isPortalMenuDestinationActive(subItem, location);
                                    return (
                                      <PortalNavLink
                                        key={subItem.title}
                                        destination={subItem}
                                        onClick={() => setMobileMenuOpen(false)}
                                        style={portalNavItemStyle(portalNav, isSubItemActive)}
                                        className={`nav-item-themed block px-3 py-2 rounded-lg text-sm ${
                                          isSubItemActive ? 'bg-blue-50 text-blue-700 font-medium' : 'hover:bg-blue-50 hover:text-blue-700'
                                        }`}
                                      >
                                        {subItem.title}
                                      </PortalNavLink>
                                    );
                                  })}
                                </div>
                              </CollapsibleContent>
                            </Collapsible>
                          );
                        } else {
                          return (
                            <PortalNavLink
                              key={item.title}
                              destination={item}
                              onClick={() => setMobileMenuOpen(false)}
                              style={portalNavItemStyle(portalNav, isActive)}
                              className={`nav-item-themed flex items-start gap-3 px-3 py-2.5 rounded-lg text-sm ${
                                isActive ? 'bg-blue-50 text-blue-700 font-medium' : 'hover:bg-blue-50 hover:text-blue-700'
                              }`}
                            >
                              <Icon className="w-4 h-4 shrink-0 mt-0.5" style={portalNavIconStyle(portalNav, isActive)} />
                              <span className="flex-1">{item.title}</span>
                              {showPendingPOWarning && (
                                <Bell className="w-4 h-4 text-warning animate-pulse" data-testid="pending-po-warning-bell-mobile" />
                              )}
                              {showInboxBadge && (
                                <Badge variant="secondary" data-testid="badge-inbox-unread-mobile">
                                  {inboxUnreadCount}
                                </Badge>
                              )}
                            </PortalNavLink>
                          );
                        }
                      })}
                    </nav>
                  </div>

                  {/* Admin Section */}
                  {filteredAdminNavigationItems.length > 0 && (
                    <div className="mb-4">
                      <div className="text-xs font-medium text-warning uppercase tracking-wider px-3 py-2" style={portalNavLabelStyle(portalNav)}>
                        Administration
                      </div>
                      <nav className="space-y-1">
                        {filteredAdminNavigationItems.map((item) => {
                          const Icon = item.icon;
                          const isActive = isPortalMenuDestinationActive(item, location)
                            || (item.subItems && item.subItems.some(sub => isPortalMenuDestinationActive(sub, location)));

                          if (item.subItems) {
                            return (
                              <Collapsible key={item.title} defaultOpen={isActive}>
                                <CollapsibleTrigger style={portalNavItemStyle(portalNav, isActive)} className={`nav-item-themed w-full flex items-start gap-3 px-3 py-2.5 rounded-lg text-sm ${
                                  isActive ? 'bg-warning/10 text-warning font-medium' : 'hover:bg-warning/10 hover:text-warning'
                                }`}>
                                  <Icon className="w-4 h-4 shrink-0 mt-0.5" style={portalNavIconStyle(portalNav, isActive)} />
                                  <span className="flex-1 text-left">{item.title}</span>
                                  <ChevronRight className="w-4 h-4 shrink-0 mt-0.5 transition-transform group-data-[state=open]:rotate-90" />
                                </CollapsibleTrigger>
                                <CollapsibleContent>
                                  <div className="pl-7 space-y-1 mt-1">
                                    {item.subItems.map(subItem => {
                                      const isSubItemActive = isPortalMenuDestinationActive(subItem, location);
                                      return (
                                        <PortalNavLink
                                          key={subItem.title}
                                          destination={subItem}
                                          onClick={() => setMobileMenuOpen(false)}
                                          style={portalNavItemStyle(portalNav, isSubItemActive)}
                                          className={`nav-item-themed block px-3 py-2 rounded-lg text-sm ${
                                            isSubItemActive ? 'bg-warning/10 text-warning font-medium' : 'hover:bg-warning/10 hover:text-warning'
                                          }`}
                                        >
                                          {subItem.title}
                                        </PortalNavLink>
                                      );
                                    })}
                                  </div>
                                </CollapsibleContent>
                              </Collapsible>
                            );
                          } else {
                            return (
                              <PortalNavLink
                                key={item.title}
                                destination={item}
                                onClick={() => setMobileMenuOpen(false)}
                                style={portalNavItemStyle(portalNav, isActive)}
                                className={`nav-item-themed flex items-start gap-3 px-3 py-2.5 rounded-lg text-sm ${
                                  isActive ? 'bg-warning/10 text-warning font-medium' : 'hover:bg-warning/10 hover:text-warning'
                                }`}
                              >
                                <Icon className="w-4 h-4 shrink-0 mt-0.5" style={portalNavIconStyle(portalNav, isActive)} />
                                <span>{item.title}</span>
                              </PortalNavLink>
                            );
                          }
                        })}
                      </nav>
                    </div>
                  )}
                    </>
                  )}
                </ScrollArea>

                {/* Footer with user info and logout */}
                <div className="border-t border-slate-200 p-4">
                  {memberInfo && (
                    <div className="space-y-3">
                      <div
                        className={`px-3 py-2 rounded-lg${hasUserCardBg ? '' : ' bg-slate-50'}`}
                        style={hasUserCardBg ? userCardBgStyle : undefined}
                      >
                        <div className="flex items-center gap-2 mb-1">
                          {memberInfo.google_id ? (
                            <SiGoogle className="w-4 h-4 text-[#4285F4]" />
                          ) : (
                            <User className="w-4 h-4 text-slate-500" style={userCardTextStyle} />
                          )}
                          <span className="text-sm font-medium text-slate-900" style={userCardTextStyle}>
                            {memberInfo.first_name} {memberInfo.last_name}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 pl-6 truncate" title={memberInfo.email} style={userCardTextStyle}>{memberInfo.email}</p>
                        {memberRole && (
                          <div className="pl-6 mt-2">
                            <RoleBadge role={memberRole} className="text-xs" />
                          </div>
                        )}
                      </div>
                      {memberInfo.hasTenantUserLink && (
                        <Button
                          variant="ghost"
                          className="w-full justify-start text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                          onClick={() => {
                            setMobileMenuOpen(false);
                            // Tenant owners manage all tenants from iconn.app root domain
                            // Portal subdomains are for members only
                            window.location.href = `https://${platformDomain(window.location.hostname)}/admin/dashboard`;
                          }}
                        >
                          <ExternalLink className="w-4 h-4 mr-2" />
                          Admin Dashboard
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        style={portalNavItemStyle(portalNav, false)}
                        className="nav-item-themed w-full justify-start hover:bg-blue-50 hover:text-blue-700 transition-colors rounded-lg"
                        onClick={() => {
                          setMobileMenuOpen(false);
                          handleLogout();
                        }}
                      >
                        <LogOut className="w-4 h-4 mr-2 shrink-0" style={portalNavIconStyle(portalNav, false)} />
                        <span>Sign Out</span>
                      </Button>
                    </div>
                  )}
                </div>
              </SheetContent>
            </Sheet>

            {!isFeatureExcluded('element_NewsTickerBar') && <NewsTickerBar />}
            {memberInfo?.isMasquerading && (
              <div className="bg-warning text-warning-foreground px-4 py-2 flex items-center justify-between gap-4 flex-shrink-0 z-50" data-testid="banner-masquerade">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <Eye className="w-4 h-4" />
                  <span>You are viewing as <strong>{memberInfo.first_name} {memberInfo.last_name}</strong></span>
                  {memberInfo.masqueradeAdminName && (
                    <span className="opacity-80">— logged in by {memberInfo.masqueradeAdminName}</span>
                  )}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="bg-white/20 border-white/40 text-white"
                  disabled={endingMasquerade}
                  onClick={async () => {
                    if (endingMasquerade) return;
                    setEndingMasquerade(true);
                    setMasqueradeReturnError('');
                    authGenerationRef.current += 1;
                    invalidateViewerSessionRequest(viewerSessionScope);
                    setSessionValidated(false);
                    routineRevalidationRef.current = false;
                    routineRevalidationInFlightRef.current = false;
                    retentionDeadlineRef.current = 0;
                    setSessionRecoveryBlocked(false);
                    setSessionRecovering(false);
                    pauseSessionWork(true);
                    setAuthResolved(false);
                    setSessionValidatedAt(0);
                    try {
                      await returnToAdmin({ queryClient });
                    } catch (error) {
                      console.error('Failed to end masquerade:', error);
                      setMasqueradeReturnError(error.message || 'Unable to return to admin. Please try again.');
                      setEndingMasquerade(false);
                      setAuthRevision(value => value + 1);
                    }
                  }}
                  data-testid="button-end-masquerade"
                >
                  <LogOut className="w-4 h-4 mr-1" />
                  {endingMasquerade ? 'Returning to admin…' : 'Return to Admin'}
                </Button>
                {masqueradeReturnError && <span role="alert">{masqueradeReturnError}</span>}
              </div>
            )}
            <a
              href="#main-content"
              className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[1000] focus:px-3 focus:py-2 focus:bg-white focus:text-slate-900 focus:rounded focus:shadow"
              data-testid="link-skip-to-content"
            >
              Skip to main content
            </a>
            {!isCanvasEditor && memberInfo?.id && (
              <SetupProgressBanner
                key={memberInfo.id}
                memberId={memberInfo.id}
                enabled={Boolean(authResolved && sessionValidated && !memberInfo.isMasquerading && memberInfo.hasTenantUserLink)}
                path={location.pathname}
              />
            )}
            {!isCanvasEditor && (
              <StandardTour area="portal" viewer={tourViewer} enabled={toursEnabled} path={location.pathname} />
            )}
            <main id="main-content" tabIndex={-1} ref={mainContentRef} className={`flex-1 ${isCanvasEditor ? 'flex flex-col overflow-hidden' : 'overflow-y-auto overflow-x-hidden'} min-h-0 overscroll-contain focus:outline-none${hasPortalPageBg ? '' : ' bg-gradient-to-br from-slate-50 to-blue-50'}`} style={hasPortalPageBg ? portalPageBgStyle : undefined}>
              <MainLandmarkContext.Provider value={true}>
              {pageOwned && !chromeReady && (
                <div role="status" aria-live="polite" className="p-6 text-sm text-muted-foreground">
                  Loading page…
                </div>
              )}
              {/* Render ALL top banners with appropriate component based on banner_type */}
              {topBanners.length > 0 && (
                <div className="w-full shrink-0">
                  {topBanners.map((banner) => (
                    banner.banner_type === 'image'
                      ? <PageBannerDisplay key={banner.id} banner={banner} />
                      : <PortalHeroBanner key={banner.id} banner={banner} />
                  ))}
                </div>
              )}
              {gettingStarted.guide && !isCanvasEditor && !/^\/workspace-guide\/?$/i.test(location.pathname)
                && authResolved && sessionValidated && !memberInfo?.isMasquerading && (
                <GettingStartedPanel guide={gettingStarted.guide} update={gettingStarted.update} />
              )}
              {/* Wrap children in BannerProvider for below-first-element banners */}
              {(pageOwned && !chromeReady)
                || (authResolved && sessionValidated && roleStatus === 'ready') ? (
                  <div
                    // Keep a definite remaining height without overriding `hidden` with a display utility.
                    className={isCanvasEditor ? 'flex-1 min-h-0 overflow-hidden' : undefined}
                    hidden={!chromeReady || roleStatus !== 'ready'}
                    aria-hidden={!chromeReady || roleStatus !== 'ready' || undefined}
                  >
                    <BannerProvider belowFirstElementBanners={belowFirstElementBanners}>
                      {childrenWithProps}
                      {portalPopupElement}
                    </BannerProvider>
                  </div>
                ) : null}
              </MainLandmarkContext.Provider>
            </main>

            <footer className="flex-shrink-0 flex-grow-0 bg-white border-t border-slate-200 py-2">
              {/* The side padding on phones keeps clear of the floating cookie button. */}
              <div className="max-w-7xl mx-auto px-16 md:px-4 text-center">
                <FooterBillingNotice />
                <div className="flex flex-wrap items-center justify-center gap-x-2 md:block">
                <a 
                  href="https://isaasi.co.uk" 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="inline-block md:mb-1 hover:opacity-80 transition-opacity"
                >
                  <img 
                    src="https://qtrypzzcjebvfcihiynt.supabase.co/storage/v1/object/public/base44-prod/public/68efc20f3e0a30fafad6dde7/fe03f7c5e_linked-aa.png" 
                    alt="isaasi"
                    className="w-6 md:w-[32px] mx-auto"
                  />
                </a>
                <p className="text-xs md:text-sm text-slate-600">
                  <span style={{ color: '#eb008c' }}>i</span>Connect by{' '}
                  <a 
                    href="https://isaasi.co.uk" 
                    target="_blank" 
                    rel="noopener noreferrer"
                    className="hover:opacity-80 transition-opacity font-medium"
                    style={{ color: '#eb008c' }}
                  >
                    isaasi
                  </a>
                  {' '}- © Copyright {new Date().getFullYear() === 2025 ? '2025' : `2025-${new Date().getFullYear()}`}
                </p>
                </div>
              </div>
            </footer>
          </div>
          
          {/* Floater Display for Portal Pages */}
          {!isFeatureExcluded('element_FloatersDisplay') && (
            <FloaterDisplay
              location="portal"
              memberInfo={memberInfo}
              organizationInfo={organizationInfo}
              authResolved={authResolved}
              sessionValidated={sessionValidated}
            />
          )}
        </div>
      </SidebarProvider>
      
      {memberInfo && memberRole?.show_bookmarks !== false && (
        <>
          <Button
            variant="default"
            size="icon"
            onClick={() => setBookmarkDrawerOpen(true)}
            className="fixed right-0 top-24 z-40 hidden !rounded-none md:inline-flex"
            data-testid="button-bookmarks-tab"
            aria-label="Open bookmarks"
          >
            <Bookmark className="w-4 h-4" />
          </Button>
          <BookmarkDrawer open={bookmarkDrawerOpen} onOpenChange={setBookmarkDrawerOpen} />
        </>
      )}

      {chromeReady && authResolved && sessionValidated && roleStatus === 'ready' && !forceBlankLayout ? inboxUnreadPopupElement : null}
    </div>
    </PortalReadiness>
  );
}

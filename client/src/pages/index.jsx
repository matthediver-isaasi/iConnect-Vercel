import { useHomepageCanonical } from "@/hooks/useHomepageCanonical";
import { useQuoteNaming } from "@/hooks/useSalesSettings";
import { getSalesDestination } from "@/lib/salesNavigation";
import { useEffect, useLayoutEffect, useRef, lazy, Suspense } from 'react';
import { syncExternalAwardApplicantRoute } from '@/lib/externalAwardApplicantAccess';
import Layout from "./Layout.jsx";
import PackageScreenGate from "@/components/PackageScreenGate";
import { BUILTIN_ARTICLE_ALIASES } from "@shared/articleAliases.js";
import { BUILTIN_MEMBER_ALIASES } from "@shared/memberAliases.js";
import { isPlatformOnlyPath, isSalesDomain } from "@shared/salesHosts.js";
import { signupRedirect } from "@shared/platformHost.js";

// Keep route-policy owners eager and component identities stable. Route-only
// administration/reporting code loads inside the existing shell boundary.
// Do not wrap Route elements: PagesContent inspects element.type for policy.
import CatchAllNotFound from "./CatchAllNotFound";

import Events from "./Events";

import HomePageRedirect from "./HomePageRedirect";

import Home from "./Home";

import EventDetails from "./EventDetails";
import EventReservation from "./EventReservation";

import BuyProgramTickets from "./BuyProgramTickets";

// VerifyMagicLink removed - using password authentication instead
// TestLogin removed - no longer needed

import Login from "./Login";
import { getOptionalLoginPage } from "./loginPageQuery";

import ResetPassword from "./ResetPassword";

const Balances = lazy(() => import("./Balances"));

const Dashboard = lazy(() => import("./Dashboard"));
const GettingStarted = lazy(() => import("./GettingStarted"));
const CpdPoints = lazy(() => import("./CpdPoints"));

import UnpackedInternationalEmployability from "./UnpackedInternationalEmployability";

import Articles from "./Articles";

const ArticleEditor = lazy(() => import("./ArticleEditor"));

import ArticleView from "./ArticleView";

import GalleryView from "./GalleryView";
import GalleryDirectory from "./GalleryDirectory";

import PublicAbout from "./PublicAbout";

import PublicContact from "./PublicContact";

import PublicEvents from "./PublicEvents";

const RoleManagement = lazy(() => import("./RoleManagement"));

const RoleAccessConfigManagement = lazy(() => import("./RoleAccessConfigManagement"));

const MemberRoleAssignment = lazy(() => import("./MemberRoleAssignment"));

const TeamMemberManagement = lazy(() => import("./TeamMemberManagement"));

const DiscountCodeManagement = lazy(() => import("./DiscountCodeManagement"));

const VoucherManagement = lazy(() => import("./VoucherManagement"));

const MonthlyFinanceReport = lazy(() => import("./MonthlyFinanceReport"));

const MembershipPaymentReport = lazy(() => import("./MembershipPaymentReport"));
const StripePayoutReport = lazy(() => import("./StripePayoutReport"));
const NMCMembershipReport = lazy(() => import("./NMCMembershipReport"));

const DirectDebitAdmin = lazy(() => import("./DirectDebitAdmin"));

const TrainingFundManagement = lazy(() => import("./TrainingFundManagement"));

const WorkflowManagement = lazy(() => import("./WorkflowManagement"));

const EmailTemplateManagement = lazy(() => import("./EmailTemplateManagement"));

const EmailPlaceholders = lazy(() => import("./EmailPlaceholders"));

import MyTickets from "./MyTickets";
import WaitingList from "./WaitingList";

const EventSettings = lazy(() => import("./EventSettings"));
const EventFunnels = lazy(() => import("./EventFunnels"));

import Bookings from "./Bookings";

import CancellationRequests from "./CancellationRequests";

import BookingAgentsManagement from "./BookingAgentsManagement";

import TourManagement from "./TourManagement";

import History from "./History";

const TicketSalesAnalytics = lazy(() => import("./TicketSalesAnalytics"));

const PendingPurchaseOrdersReport = lazy(() => import("./PendingPurchaseOrdersReport"));

import Resources from "./Resources";

import PublicResources from "./PublicResources";

const ResourceSettings = lazy(() => import("./ResourceSettings"));

const ResourceManagement = lazy(() => import("./ResourceManagement"));

const FileManagement = lazy(() => import("./FileManagement"));

import TagManagement from "./TagManagement";

import JobBoard from "./JobBoard";

import JobDetails from "./JobDetails";

import PostJob from "./PostJob";

import JobPostSuccess from "./JobPostSuccess";

import DirectDebitReturn from "./DirectDebitReturn";
import MonthlyCardReturn from "./MonthlyCardReturn";
import { getMembershipReturnPageName, MEMBERSHIP_RETURN_ROUTES } from "@/lib/membershipPaymentReturn";

const JobBoardSettings = lazy(() => import("./JobBoardSettings"));

const JobPostingManagement = lazy(() => import("./JobPostingManagement"));

import MyJobPostings from "./MyJobPostings";

const PageBannerManagement = lazy(() => import("./PageBannerManagement"));

const IEditPageManagement = lazy(() => import("./IEditPageManagement"));

const IEditTemplateManagement = lazy(() => import("./IEditTemplateManagement"));

const IEditPageEditor = lazy(() => import("./IEditPageEditor"));

const CanvasPageEditor = lazy(() => import("./CanvasPageEditor"));
const CanvasFooterManagement = lazy(() => import("./CanvasFooterManagement"));
const CanvasFooterEditor = lazy(() => import("./CanvasFooterEditor"));
const PopupManagement = lazy(() => import("./PopupManagement"));
const CanvasPopupEditor = lazy(() => import("./CanvasPopupEditor"));

import testpage from "./testpage";

const NavigationManagement = lazy(() => import("./NavigationManagement"));

import Preferences from "./Preferences";

import EmailPreferences from "./EmailPreferences";

import PublicArticles from "./PublicArticles";

import MemberHandleManagement from "./MemberHandleManagement";

const ButtonElements = lazy(() => import("./ButtonElements"));

const ButtonStyleManagement = lazy(() => import("./ButtonStyleManagement"));

import BorderRadiusSettings from "./BorderRadiusSettings";

const AwardManagement = lazy(() => import("./AwardManagement"));
const Awards = lazy(() => import("./Awards"));
const Judging = lazy(() => import("./Judging"));
const AwardApplications = lazy(() => import("./AwardApplications"));
const AwardCertificate = lazy(() => import("./AwardCertificate"));
const AwardApplication = lazy(() => import("./AwardApplication"));

const BadgeManagement = lazy(() => import("./BadgeManagement"));

import Team from "./Team";

import MemberDirectory from "./MemberDirectory";

const WallOfFameManagement = lazy(() => import("./WallOfFameManagement"));

import DynamicPage from "./DynamicPage";

import sharon from "./sharon";

import content from "./content";

import icontent from "./icontent";

import ViewPage from "./ViewPage";

import ParamTest from "./ParamTest";

import TeamInviteSettings from "./TeamInviteSettings";

import OrganisationDirectory from "./OrganisationDirectory";
import OrganisationDirectoryMembers from "./OrganisationDirectoryMembers";

const OrganisationsList = lazy(() => import("./OrganisationsList"));

const OrganisationGroups = lazy(() => import("./OrganisationGroups"));

const MembersList = lazy(() => import("./MembersList"));
const MemberDetail = lazy(() => import("./MemberDetail"));

const FloaterManagement = lazy(() => import("./FloaterManagement"));

const FormManagement = lazy(() => import("./FormManagement"));

const FormBuilder = lazy(() => import("./FormBuilder"));

import FormView from "./FormView";
import MembershipChange from "./MembershipChange";

import EmbedForm from "./EmbedForm";
import CaseStudyUpload from "./CaseStudyUpload";

import EmbedResource from "./EmbedResource";

import EmbedEvent from "./EmbedEvent";

import EmbedAlternativeSigner from "./EmbedAlternativeSigner";

import PublicBooking from "./PublicBooking";

import MyBookings from "./MyBookings";

import MemberDirectorySettings from "./MemberDirectorySettings";

const FormSubmissions = lazy(() => import("./FormSubmissions"));

const FormSubmissionView = lazy(() => import("./FormSubmissionView"));

const FormSettings = lazy(() => import("./FormSettings"));

const NewsEditor = lazy(() => import("./NewsEditor"));

import NewsView from "./NewsView";

import News from "./News";

import PublicNews from "./PublicNews";

import NewsSettings from "./NewsSettings";

import NewsPreview from "./NewsPreview";

import ArticlePreview from "./ArticlePreview";
const SharedCustomObjectReport = lazy(() => import("./SharedCustomObjectReport"));

const DataExport = lazy(() => import("./DataExport"));

const ImportManager = lazy(() => import("./ImportManager"));

import SiteMap from "./SiteMap";

import Support from "./Support";
import Help from "./Help";
import HelpArticleView from "./HelpArticleView";

const SupportManagement = lazy(() => import("./SupportManagement"));

const PortalNavigationManagement = lazy(() => import("./PortalNavigationManagement"));
const MobileNavigationManagement = lazy(() => import("./MobileNavigationManagement"));

import CategoryManagement from "./CategoryManagement";

const MemberGroupManagement = lazy(() => import("./MemberGroupManagement"));
const MemberGroupSettings = lazy(() => import("./MemberGroupSettings"));

import MemberGroups from "./MemberGroups";

import MemberGroupDetail from "./MemberGroupDetail";

import VolunteerBoard from "./VolunteerBoard";

import GroupEmail from "./GroupEmail";

import GroupProjects from "./GroupProjects";

import GroupEvents from "./GroupEvents";

import ArticlesSettings from "./ArticlesSettings";

import GuestWriterManagement from "./GuestWriterManagement";
import SpeakerManagement from "./SpeakerManagement";
import SponsorManagement from "./SponsorManagement";

const CardDeckManagement = lazy(() => import("./CardDeckManagement"));

const OrganisationDirectorySettings = lazy(() => import("./OrganisationDirectorySettings"));

import InstalledFonts from "./InstalledFonts";

const PortalMenuManagement = lazy(() => import("./PortalMenuManagement"));
const CPDCertificateTemplates = lazy(() => import("./CPDCertificateTemplates"));
const LearningOverview = lazy(() => import("./learning/LearningOverview"));
const LearningCourses = lazy(() => import("./learning/LearningCourses"));
const LearningCourseEditor = lazy(() => import("./learning/LearningCourseEditor"));
const LearningLearners = lazy(() => import("./learning/LearningLearners"));
const LearningSettings = lazy(() => import("./learning/LearningSettings"));
import CourseCatalogue from "./learning/CourseCatalogue";
import CourseDetail from "./learning/CourseDetail";
const MyLearning = lazy(() => import("./learning/MyLearning"));
const CoursePlayer = lazy(() => import("./learning/CoursePlayer"));
const BadgeTemplates = lazy(() => import("./BadgeTemplates"));
const PrintStations = lazy(() => import("./PrintStations"));

import MemberGroupAssignmentReport from "./MemberGroupAssignmentReport";

import MemberGroupInviteReport from "./MemberGroupInviteReport";

import MemberGroupClassificationReport from "./MemberGroupClassificationReport";

import TeamEngagementReport from "./TeamEngagementReport";

import MemberGroupGuestManagement from "./MemberGroupGuestManagement";

import TeamSettings from "./TeamSettings";

const PreferenceSettings = lazy(() => import("./PreferenceSettings"));

const CustomFieldsAdmin = lazy(() => import("./CustomFieldsAdmin"));
const MemberLifecycle = lazy(() => import("./MemberLifecycle"));
const CustomObjectsAdmin = lazy(() => import("./CustomObjectsAdmin"));
const CustomObjectDetail = lazy(() => import("./CustomObjectsAdmin").then(module => ({ default: module.CustomObjectDetail })));
const CustomObjectRecordDetail = lazy(() => import("./CustomObjectRecords").then(module => ({ default: module.CustomObjectRecordDetail })));
const CustomObjectRecordForm = lazy(() => import("./CustomObjectRecords").then(module => ({ default: module.CustomObjectRecordForm })));
const CustomObjectRecordList = lazy(() => import("./CustomObjectRecords").then(module => ({ default: module.CustomObjectRecordList })));

import ZoomWebinarProvisioning from "./ZoomWebinarProvisioning";

const CreateEvent = lazy(() => import("./CreateEvent"));

const EditEvent = lazy(() => import("./EditEvent"));

import PageVisibilitySettings from "./PageVisibilitySettings";

const CommunicationsManagement = lazy(() => import("./CommunicationsManagement"));

const EmailCampaignEdit = lazy(() => import("./EmailCampaignEdit"));

const AdminMemberEdit = lazy(() => import("./AdminMemberEdit"));

import MyOrganisation from "./MyOrganisation";

import OrganisationPreferences from "./OrganisationPreferences";

import MemberPreferences from "./MemberPreferences";

import MemberRoleReport from "./MemberRoleReport";

const DynamicDirectoryManagement = lazy(() => import("./DynamicDirectoryManagement"));

import DynamicDirectoryView from "./DynamicDirectoryView";

import RedirectManagement from "./RedirectManagement";

import ProjectBoards from "./ProjectBoards";

import ProjectBoard from "./ProjectBoard";

const ReportsDashboard = lazy(() => import("./ReportsDashboard"));
const Sales = lazy(() => import("./Sales"));
const EventAllocationManager = lazy(() => import("@/components/sales/EventAllocationManager"));

const AIReports = lazy(() => import("./AIReports"));
const AccessibilityAudits = lazy(() => import("./AccessibilityAudits"));
const CanvasLinksManager = lazy(() => import("./CanvasLinksManager"));
import EventCheckIn from "./EventCheckIn";
import EventCheckInDashboard from "./EventCheckInDashboard";
import EventsMessaging from "./EventsMessaging";
import EventAnnouncements from "./EventAnnouncements";

const EventRegistrationReport = lazy(() => import("./EventRegistrationReport"));
const PublicInvoicePoReport = lazy(() => import("./PublicInvoicePoReport"));
const ComplimentaryMembershipReport = lazy(() => import("./ComplimentaryMembershipReport"));

const EventBudgetReport = lazy(() => import("./EventBudgetReport"));

const FormConversionReport = lazy(() => import("./FormConversionReport"));
const SurveyReports = lazy(() => import("./SurveyReports"));

const OrganisationEngagementReport = lazy(() => import("./OrganisationEngagementReport"));

const MembershipTierManagement = lazy(() => import("./MembershipTierManagement"));

const MembershipSettings = lazy(() => import("./MembershipSettings"));

import SearchResults from "./SearchResults";

import Forum from "./Forum";

import Inbox from "./Inbox";

import ForumThread from "./ForumThread";

import ForumManagement from "./ForumManagement";

const FundraisingManagement = lazy(() => import("./FundraisingManagement"));

const CampaignEdit = lazy(() => import("./CampaignEdit"));

import DonatePage from "./DonatePage";

import CampaignRegisterPage from "./CampaignRegisterPage";

import FundraiserLoginPage from "./FundraiserLoginPage";

import FundraiserDashboardPage from "./FundraiserDashboardPage";

import CampaignsPage from "./CampaignsPage";

import MembershipFeePage from "./MembershipFeePage";
import SubmitPOPage from "./SubmitPOPage";
import GroupBookingPage from "./GroupBookingPage";
import GuestApprovalPage from "./GuestApprovalPage";
import WaitingListRemovalPage from "./WaitingListRemovalPage";
import MemberGroupRoleInvitePage from "./MemberGroupRoleInvitePage";
import TeamInvitePage from "./TeamInvitePage";
import DirectDebitInvitationPage from "./DirectDebitInvitationPage";
import DirectDebitMigrationPage from "./DirectDebitMigrationPage";

const MembershipFees = lazy(() => import("./MembershipFees"));

const CreateComplexEvent = lazy(() => import("./CreateComplexEvent"));
import PublicComplexEvents from "./PublicComplexEvents";
import ComplexEventDetail from "./ComplexEventDetail";

import TenantSignup from "./TenantSignup";
import SignupVerify from "./SignupVerify";

import DomainSettings from "./DomainSettings";

import AdminLogin from "./admin/AdminLogin";
import AdminShell from "@/components/admin/AdminShell";
import AdminFullScreen from "@/components/admin/AdminFullScreen";
import AdminLaunchWorkshop from "./admin/AdminLaunchWorkshop";
const AdminDashboard = lazy(() => import("./admin/AdminDashboard"));
const AdminSettings = lazy(() => import("./admin/AdminSettings"));
const OnboardingWizard = lazy(() => import("./admin/OnboardingWizard"));
const PlanUsage = lazy(() => import("./admin/PlanUsage"));
const OrganisationDetails = lazy(() => import("./admin/OrganisationDetails"));
const AiDesignStudio = lazy(() => import("./admin/AiDesignStudio"));
const AdminBranding = lazy(() => import("./admin/AdminBranding"));
const MicrositeManagement = lazy(() => import("./MicrositeManagement"));
const AdminLmicCountries = lazy(() => import("./admin/AdminLmicCountries"));
const AdminDomains = lazy(() => import("./admin/AdminDomains"));
const AdminTeam = lazy(() => import("./admin/AdminTeam"));
const AdminEmailLogs = lazy(() => import("./admin/AdminEmailLogs"));
const AdminScheduledTasks = lazy(() => import("./admin/AdminScheduledTasks"));
const AdminPaymentAttention = lazy(() => import("./admin/AdminPaymentAttention"));
const AdminIntegrations = lazy(() => import("./admin/AdminIntegrations"));
const AdminHelp = lazy(() => import("./admin/AdminHelp"));
const AdminHelpArticle = lazy(() => import("./admin/AdminHelpArticle"));
const AdminSupport = lazy(() => import("./admin/AdminSupport"));
const AdminSupportTicket = lazy(() => import("./admin/AdminSupportTicket"));
const AdminZohoCrmSync = lazy(() => import("./admin/AdminZohoCrmSync"));
import SaasLanding from "./admin/SaasLanding";
import LaunchWorkshop from "./LaunchWorkshop";
import BespokeEnquiry from "./BespokeEnquiry";
import Solutions from "./Solutions";
import SalesPricing from "./SalesPricing";
import SalesPlatform from "./SalesPlatform";
import SalesPartnership from "./SalesPartnership";
import CaseStudies from "./CaseStudies";
import BookDemo from "./BookDemo";
import SalesPrivacy from "./SalesPrivacy";
import AireSupport from "./AireSupport";
import AireLegal from "./AireLegal";
import SalesCommercial from "./SalesCommercial";
import YourMembershipAlternative from "./YourMembershipAlternative";

import PlatformLogin from "./platform/PlatformLogin";
const PlatformAdmin = lazy(() => import("./platform/PlatformAdmin"));
const PlatformSetup = lazy(() => import("./platform/PlatformSetup"));

const DueDiligenceDashboard = lazy(() => import("./DueDiligenceDashboard"));
const DueDiligenceConfig = lazy(() => import("./DueDiligenceConfig"));
const ReviewSubmission = lazy(() => import("./ReviewSubmission"));
const DueDiligenceReports = lazy(() => import("./DueDiligenceReports"));

import BriefManagement from "./BriefManagement";
import BriefDetail from "./BriefDetail";
import BriefSettings from "./BriefSettings";
import ExternalWriters from "./ExternalWriters";

import MemberDemo from "./MemberDemo";

import BnmsMemberDemo from "./BnmsMemberDemo";

import AespMemberDemo from "./AespMemberDemo";
import PublicSalesQuote from "./PublicSalesQuote";
import PublicSalesTicketRegistration from "./PublicSalesTicketRegistration";

import PhotoGalleries from "./PhotoGalleries";

import { RouteLoadingBoundary } from '@/components/routing/RouteLoadingBoundary';
import { BrowserRouter as Router, Navigate, Route, Routes, useLocation, useParams, useSearchParams, createRoutesFromChildren, matchRoutes } from 'react-router-dom';
import { LayoutProvider } from '@/contexts/LayoutContext';
import { useLayoutContext, usePageLayoutDecision } from '@/contexts/LayoutContext';
import { RouteLayoutProvider } from '@/contexts/RouteLayoutContext';
import { PublicPageNavigationProvider } from '@/components/navigation/PublicPageNavigation';
import { getTenantSlugFromLocation } from '@/api/publicClient';
import { getEarlyPublicPageRequest } from './dynamicPageFirstLoad';
import { useTenantBranding } from '@/contexts/TenantBrandingContext';
import { useMicrosite } from '@/contexts/MicrositeContext';
import { MicrositeProvider } from '@/contexts/MicrositeContext';
import PlanQuotaDialog from '@/components/PlanQuotaDialog';
import { ArticleUrlProvider } from '@/contexts/ArticleUrlContext';
import { MemberTerminologyProvider } from '@/contexts/MemberTerminologyContext';
import { DynamicMemberRedirector } from '@/components/routing/DynamicMemberRedirector';
import { memberPageForPath } from '@/lib/memberDetailState.mjs';
import { buildComponentPageNames, resolveRoutePageName } from '@/lib/routePageClassification';
import { useQuery } from '@tanstack/react-query';
import { useSessionMemberRole } from '@/hooks/useSessionMemberRole';
import { publicClient } from '@/api/publicClient';
const CanvasPageRenderer = lazy(() => import('@/components/canvas/CanvasPageRenderer'));

function SmartLoginRoute() {
    const { data, isLoading, isError } = useQuery({
        queryKey: ['public-canvas-login-page'],
        queryFn: getOptionalLoginPage,
        staleTime: 60_000,
        retry: false,
    });
    const page = data?.page;
    const blocks = (page?.canvas_design?.root?.sections || []).flatMap(s => s.children || []);
    const hasLoginBlock = blocks.some(b => b.type === 'login-form');
    const useCanvas = page?.builder_type === 'canvas' && page?.status === 'published' && hasLoginBlock;
    usePageLayoutDecision(isLoading ? null : {
        publicChrome: isError ? 'none' : useCanvas ? (page.hide_chrome ? 'none' : page.public_chrome || 'both') : 'both',
        forcePublicLayout: true,
        forceBlankLayout: useCanvas && !!page.hide_chrome,
    });
    if (isLoading) return null;
    if (page?.builder_type === 'canvas' && page?.status === 'published' && hasLoginBlock) {
        return (
            <Suspense fallback={null}>
                <CanvasPageRenderer page={page} symbols={data?.symbols} />
            </Suspense>
        );
    }
    return <Login />;
}

// ScrollToTop component - scrolls to top on pathname changes, preserves anchor navigation
function ScrollToTop() {
    const { pathname, hash } = useLocation();
    const prevPathname = useRef(pathname);
    
    useEffect(() => {
        // Only scroll to top when pathname changes (not hash changes)
        // And only if there's no hash (anchor) in the URL
        if (prevPathname.current !== pathname) {
            if (!hash) {
                window.scrollTo({ top: 0, behavior: 'instant' });
            }
            prevPathname.current = pathname;
        }
    }, [pathname, hash]);
    
    return null;
}

const PAGES = {
    
    Events: Events,
    
    Home: Home,
    
    EventDetails: EventDetails,
    EventReservation: EventReservation,
    
    BuyProgramTickets: BuyProgramTickets,
    
    // VerifyMagicLink removed - using password authentication
    // TestLogin removed - no longer needed
    
    Login: Login,
    
    Signup: TenantSignup,
    
    DomainSettings: DomainSettings,
    
    ResetPassword: ResetPassword,
    
    Balances: Balances,
    
    Dashboard: Dashboard,
    GettingStarted: GettingStarted,
    'workspace-guide': GettingStarted,
    CpdPoints: CpdPoints,
    
    UnpackedInternationalEmployability: UnpackedInternationalEmployability,
    
    Articles: Articles,
    
    ArticleEditor: ArticleEditor,
    
    ArticleView: ArticleView,
    
    GalleryView: GalleryView,
    GalleryDirectory: GalleryDirectory,
    
    PublicAbout: PublicAbout,
    
    PublicContact: PublicContact,
    
    PublicEvents: PublicEvents,
    
    RoleManagement: RoleManagement,
    
    RoleAccessConfigManagement: RoleAccessConfigManagement,
    
    MemberRoleAssignment: MemberRoleAssignment,
    
    TeamMemberManagement: TeamMemberManagement,
    
    DiscountCodeManagement: DiscountCodeManagement,
    
    VoucherManagement: VoucherManagement,
    
    MonthlyFinanceReport: MonthlyFinanceReport,

    MembershipPaymentReport: MembershipPaymentReport,
    StripePayoutReport: StripePayoutReport,
    NMCMembershipReport: NMCMembershipReport,
    
    DirectDebitAdmin: DirectDebitAdmin,
    
    TrainingFundManagement: TrainingFundManagement,
    
    WorkflowManagement: WorkflowManagement,
    
    EmailTemplateManagement: EmailTemplateManagement,
    
    EmailPlaceholders: EmailPlaceholders,
    
    MyTickets: MyTickets,
    waitingList: WaitingList,
    
    EventSettings: EventSettings,
    EventFunnels: EventFunnels,
    
    Bookings: Bookings,
    
    CancellationRequests: CancellationRequests,
    
    BookingAgentsManagement: BookingAgentsManagement,
    
    TourManagement: TourManagement,
    
    History: History,
    
    TicketSalesAnalytics: TicketSalesAnalytics,
    PendingPurchaseOrdersReport: PendingPurchaseOrdersReport,
    EventRegistrationReport: EventRegistrationReport,
    PublicInvoicePoReport: PublicInvoicePoReport,
    ComplimentaryMembershipReport: ComplimentaryMembershipReport,
    EventBudgetReport: EventBudgetReport,
    FormConversionReport: FormConversionReport,
    SurveyReports: SurveyReports,
    OrganisationEngagementReport: OrganisationEngagementReport,
    MembershipTierManagement: MembershipTierManagement,
    MembershipSettings: MembershipSettings,
    MembershipFees: MembershipFees,
    FundraisingManagement: FundraisingManagement,
    CampaignEdit: CampaignEdit,
    
    Resources: Resources,
    
    PublicResources: PublicResources,
    
    ResourceSettings: ResourceSettings,
    
    ResourceManagement: ResourceManagement,
    
    FileManagement: FileManagement,
    
    TagManagement: TagManagement,
    
    JobBoard: JobBoard,
    
    JobDetails: JobDetails,
    
    PostJob: PostJob,
    
    JobPostSuccess: JobPostSuccess,
    
    DirectDebitReturn: DirectDebitReturn,
    MonthlyCardReturn: MonthlyCardReturn,
    
    JobBoardSettings: JobBoardSettings,
    
    JobPostingManagement: JobPostingManagement,
    
    MyJobPostings: MyJobPostings,
    
    PageBannerManagement: PageBannerManagement,
    
    IEditPageManagement: IEditPageManagement,
    
    IEditTemplateManagement: IEditTemplateManagement,
    
    IEditPageEditor: IEditPageEditor,
    
    CanvasPageEditor: CanvasPageEditor,
    CanvasFooterManagement: CanvasFooterManagement,
    CanvasFooterEditor: CanvasFooterEditor,
    PopupManagement: PopupManagement,
    CanvasPopupEditor: CanvasPopupEditor,
    
    testpage: testpage,
    
    NavigationManagement: NavigationManagement,
    
    MicrositeManagement: MicrositeManagement,
    
    Preferences: Preferences,
    
    AboutMe: Preferences,
    
    'about-me': Preferences,
    
    PublicArticles: PublicArticles,
    
    MemberHandleManagement: MemberHandleManagement,
    
    ButtonElements: ButtonElements,
    
    ButtonStyleManagement: ButtonStyleManagement,
    
    BorderRadiusSettings: BorderRadiusSettings,
    
    AwardManagement: AwardManagement,
    Awards: Awards,
    Judging: Judging,
    AwardApplications: AwardApplications,
    AwardCertificate: AwardCertificate,
    AwardApplication: AwardApplication,
    
    BadgeManagement: BadgeManagement,
    
    Team: Team,
    
    MemberDirectory: MemberDirectory,
    
    WallOfFameManagement: WallOfFameManagement,
    
    DynamicPage: DynamicPage,
    
    sharon: sharon,
    
    content: content,
    
    icontent: icontent,
    
    ViewPage: ViewPage,
    
    ParamTest: ParamTest,
    
    TeamInviteSettings: TeamInviteSettings,
    
    OrganisationDirectory: OrganisationDirectory,
    
    OrganisationsList: OrganisationsList,
    OrganisationGroups: OrganisationGroups,
    MembersList: MembersList,
    MemberDetail: MemberDetail,
    
    FloaterManagement: FloaterManagement,
    
    FormManagement: FormManagement,
    
    FormBuilder: FormBuilder,
    
    FormView: FormView,
    MembershipChange: MembershipChange,
    
    MemberDirectorySettings: MemberDirectorySettings,
    
    FormSubmissions: FormSubmissions,
    
    FormSubmissionView: FormSubmissionView,
    
    FormSettings: FormSettings,
    
    NewsEditor: NewsEditor,
    
    NewsView: NewsView,
    
    News: News,
    
    PublicNews: PublicNews,
    
    NewsSettings: NewsSettings,

    NewsPreview: NewsPreview,
    
    ArticlePreview: ArticlePreview,
    SharedCustomObjectReport: SharedCustomObjectReport,
    InternalReport: InternalReportPortalRoute,
    
    DataExport: DataExport,
    ImportManager: ImportManager,
    
    SiteMap: SiteMap,
    
    Support: Support,
    Help: Help,
    HelpArticleView: HelpArticleView,
    
    SupportManagement: SupportManagement,
    
    PortalNavigationManagement: PortalNavigationManagement,
    
    MobileNavigationManagement: MobileNavigationManagement,
    
    CategoryManagement: CategoryManagement,
    
    MemberGroupManagement: MemberGroupManagement,
    
    MemberGroupSettings: MemberGroupSettings,
    
    MemberGroups: MemberGroups,
    
    MemberGroupDetail: MemberGroupDetail,
    
    VolunteerBoard: VolunteerBoard,
    
    GroupEmail: GroupEmail,
    
    GroupProjects: GroupProjects,
    
    GroupEvents: GroupEvents,
    
    ArticlesSettings: ArticlesSettings,
    
    GuestWriterManagement: GuestWriterManagement,
    
    SpeakerManagement: SpeakerManagement,
    SponsorManagement: SponsorManagement,
    
    CardDeckManagement: CardDeckManagement,
    
    OrganisationDirectorySettings: OrganisationDirectorySettings,
    
    InstalledFonts: InstalledFonts,
    
    PortalMenuManagement: PortalMenuManagement,
    CPDCertificateTemplates: CPDCertificateTemplates,
    LearningOverview: LearningOverview,
    LearningCourses: LearningCourses,
    LearningCourseEditor: LearningCourseEditor,
    LearningLearners: LearningLearners,
    LearningSettings: LearningSettings,
    CourseCatalogue: CourseCatalogue,
    CourseDetail: CourseDetail,
    MyLearning: MyLearning,
    CoursePlayer: CoursePlayer,
    BadgeTemplates: BadgeTemplates,
    PrintStations: PrintStations,
    
    MemberGroupAssignmentReport: MemberGroupAssignmentReport,
    
    MemberGroupInviteReport: MemberGroupInviteReport,
    
    MemberGroupClassificationReport: MemberGroupClassificationReport,
    
    TeamEngagementReport: TeamEngagementReport,
    
    MemberGroupGuestManagement: MemberGroupGuestManagement,
    
    TeamSettings: TeamSettings,
    
    PreferenceSettings: PreferenceSettings,
    
    CustomFieldsAdmin: CustomFieldsAdmin,
    MemberLifecycle: MemberLifecycle,
    CustomObjectsAdmin: CustomObjectsAdmin,
    
    ZoomWebinarProvisioning: ZoomWebinarProvisioning,
    
    CreateEvent: CreateEvent,
    
    EditEvent: EditEvent,
    
    PageVisibilitySettings: PageVisibilitySettings,
    
    CommunicationsManagement: CommunicationsManagement,
    
    EmailCampaignEdit: EmailCampaignEdit,
    
    AdminMemberEdit: AdminMemberEdit,
    
    MyOrganisation: MyOrganisation,
    
    MemberRoleReport: MemberRoleReport,
    
    DynamicDirectoryManagement: DynamicDirectoryManagement,
    
    DynamicDirectoryView: DynamicDirectoryView,
    
    SearchResults: SearchResults,
    Search: SearchResults,
    search: SearchResults,
    
    DueDiligenceDashboard: DueDiligenceDashboard,
    DueDiligenceConfig: DueDiligenceConfig,
    ReviewSubmission: ReviewSubmission,
    
    BriefManagement: BriefManagement,
    BriefDetail: BriefDetail,
    BriefSettings: BriefSettings,
    ExternalWriters: ExternalWriters,

    MemberDemo: MemberDemo,

    BnmsMemberDemo: BnmsMemberDemo,

    AespMemberDemo: AespMemberDemo,

    PhotoGalleries: PhotoGalleries,
    
    Forum: Forum,
    Inbox: Inbox,
    ForumThread: ForumThread,
    ForumManagement: ForumManagement,
    
    AIReports: AIReports,
    AccessibilityAudits: AccessibilityAudits,
    CanvasLinksManager: CanvasLinksManager,
    EventCheckIn: EventCheckIn,
    EventCheckInDashboard: EventCheckInDashboard,
    EventsMessaging: EventsMessaging,
    EventAnnouncements: EventAnnouncements,
    SalesDashboard: Sales,
    SalesPipeline: Sales,
    SalesOpportunities: Sales,
    SalesQuotes: Sales,
    SalesRoute: Sales,
    SalesCatalogue: Sales,
    SalesProducts: Sales,
    SalesBundles: Sales,
    SalesTasks: Sales,
    SalesReports: Sales,
    SalesSettings: Sales,
    
    CreateComplexEvent: CreateComplexEvent,
    PublicComplexEvents: PublicComplexEvents,
    ComplexEventDetail: ComplexEventDetail,
}

// Matched-route classification for parameterised routes the URL classifier
// cannot name (e.g. /FormSubmission/:id). ProjectBoard is not in PAGES but
// uses the projects.board-view page key.
const ROUTE_COMPONENT_PAGE_NAMES = buildComponentPageNames(PAGES, [[ProjectBoard, 'ProjectBoard']]);
const DYNAMIC_ROUTE_COMPONENTS = new Set([DynamicPage]);
// Parameterised routes that are intentionally guest-readable keep the hybrid
// "_DynamicPage" policy: unknown multi-segment URLs, article author listings
// and folder article URLs, dynamic directories and shared news previews.
const HYBRID_ROUTE_COMPONENTS = new Set([CatchAllNotFound, Articles, ArticleView, DynamicDirectoryView, NewsPreview]);

function _getCurrentPage(url, quoteNaming) {
    if (url.split('?')[0].replace(/\/$/, '').toLowerCase() === '/eventreservation') return 'EventReservation';
    if (url.endsWith('/')) {
        url = url.slice(0, -1);
    }
    
    // Handle parameterized routes like /members/:id (and member-list aliases)
    const urlParts = url.split('/').filter(Boolean);
    if (urlParts[0]?.toLowerCase() === 'article-preview') return 'ArticlePreview';
    if (urlParts[0]?.toLowerCase() === 'shared-reports') return 'SharedCustomObjectReport';
    if (urlParts[0]?.toLowerCase() === 'internal-reports') return 'InternalReport';
    if (urlParts[0]?.toLowerCase() === 'courses') {
        return urlParts[1] ? 'CourseDetail' : 'CourseCatalogue';
    }
    if (urlParts[0]?.toLowerCase() === 'my-learning') {
        return urlParts[1]?.toLowerCase() === 'courses' && urlParts[2] ? 'CoursePlayer' : 'MyLearning';
    }
    if (urlParts[0]?.toLowerCase() === 'learning') {
        const learningSection = urlParts[1]?.toLowerCase() || 'overview';
        if (learningSection === 'courses' && urlParts[2]) return 'LearningCourseEditor';
        if (learningSection === 'courses') return 'LearningCourses';
        if (learningSection === 'learners') return 'LearningLearners';
        if (learningSection === 'settings') return 'LearningSettings';
        return 'LearningOverview';
    }
    if (urlParts[0]?.toLowerCase() === 'sales') {
        const salesPage = urlParts[1]?.toLowerCase() || 'dashboard';
        const salesPages = {
            dashboard: 'SalesDashboard',
            pipeline: 'SalesPipeline',
            opportunities: 'SalesOpportunities',
            quotes: 'SalesQuotes',
            catalogue: 'SalesCatalogue',
            products: 'SalesProducts',
            bundles: 'SalesBundles',
            tasks: 'SalesTasks',
            reports: 'SalesReports',
            settings: 'SalesSettings',
        };
        return salesPages[salesPage] || (getSalesDestination(url, quoteNaming)?.key === 'quotes' ? 'SalesQuotes' : 'SalesRoute');
    }
    if (urlParts[0]?.toLowerCase() === 'customobjectsadmin') {
        return 'CustomObjectsAdmin';
    }
    if (urlParts[0]?.toLowerCase() === 'cpdcertificatetemplates') {
        return 'CPDCertificateTemplates';
    }
    if (urlParts[0]?.toLowerCase() === 'badgetemplates') {
        return 'BadgeTemplates';
    }
    if (urlParts[0]?.toLowerCase() === 'awards') {
        return 'Awards';
    }
    if (urlParts[0]?.toLowerCase() === 'judging') {
        return 'Judging';
    }
    if (urlParts[0]?.toLowerCase() === 'award-applications') {
        return 'AwardApplications';
    }
    if (urlParts[0]?.toLowerCase() === 'award-certificate') {
        return 'AwardCertificate';
    }
    if (urlParts[0]?.toLowerCase() === 'award-application') {
        return 'AwardApplication';
    }
    if (
        urlParts.length >= 3 &&
        urlParts[0]?.toLowerCase() === 'organisationdirectory' &&
        urlParts[1]?.toLowerCase() === 'members'
    ) {
        return 'OrganisationDirectory';
    }
    const memberPage = memberPageForPath(url);
    if (memberPage) return memberPage;
    
    if (urlParts.length >= 2 && urlParts[0].toLowerCase() === 'events') {
        return 'EventDetails';
    }
    
    if (urlParts.length >= 2 && urlParts[0].toLowerCase() === 'session-events') {
        return 'ComplexEventDetail';
    }
    
    // Survey assignment and explicit form-slug routes use FormView's hybrid
    // access policy, including its normal authenticated-member handling.
    if (urlParts.length >= 2 && ['survey', 'forms'].includes(urlParts[0].toLowerCase())) {
        return 'FormView';
    }

    if (urlParts.length >= 2 && urlParts[0].toLowerCase() === 'gallery') {
        return 'GalleryView';
    }
    if (urlParts.length === 1 && urlParts[0]?.toLowerCase() === 'galleries') {
        return 'GalleryDirectory';
    }
    
    if (urlParts.length >= 2 && urlParts[0].toLowerCase() === 'help') {
        return 'HelpArticleView';
    }
    
    const membershipReturnPage = getMembershipReturnPageName(url);
    if (membershipReturnPage) return membershipReturnPage;
    
    let urlLastPart = url.split('/').pop();
    if (urlLastPart.includes('?')) {
        urlLastPart = urlLastPart.split('?')[0];
    }
    
    // Handle root path - use HomePageRedirect (which is a hybrid page)
    if (!urlLastPart || urlLastPart === '') {
        return 'HomePageRedirect';
    }

    const pageName = Object.keys(PAGES).find(page => page.toLowerCase() === urlLastPart.toLowerCase());
    // Return "_DynamicPage" for unrecognized routes (CMS pages like /homely)
    // This allows Layout to treat them as hybrid pages that handle their own auth
    return pageName || "_DynamicPage";
}

// Task #3331: /survey/:token — a survey opened via its event-assignment
// link. FormView resolves everything server-side from the token.
function SurveyAssignmentRoute() {
    const { token } = useParams();
    return <FormView assignmentToken={token} />;
}

function ProfileAffiliationFormRoute() {
    const { slug } = useParams();
    return <FormView slug={slug} />;
}

function InternalReportPortalRoute() {
    const { authResolved, sessionValidated, memberInfo } = useLayoutContext();
    const returnTo = window.location.pathname + window.location.search;
    if (!authResolved || !sessionValidated || !memberInfo?.id) {
        return <main className="mx-auto max-w-xl px-4 py-12">
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                <h1 className="text-lg font-semibold text-slate-900">Sign in to view this report</h1>
                <p className="mt-2 text-sm text-slate-600">Internal report links require your normal iConnect sign-in and a role grant.</p>
                <a className="mt-4 inline-flex rounded-md bg-teal-800 px-4 py-2 text-sm font-medium text-white hover:bg-teal-900" href={`/Login?returnTo=${encodeURIComponent(returnTo)}`}>Sign in</a>
            </section>
        </main>;
    }
    return <SharedCustomObjectReport internalMode />;
}

// Create a wrapper component that uses useLocation inside the Router context
function PagesContent() {
    const quoteNaming = useQuoteNaming();
    useHomepageCanonical();
    const location = useLocation();
    useLayoutEffect(syncExternalAwardApplicantRoute, [location.pathname, location.search, location.hash]);
    const { branding, loading: brandingLoading } = useTenantBranding();
    const { authResolved, sessionValidated, sessionRoleSnapshot, memberInfo, memberRole } = useLayoutContext();
    const { roleStatus } = useSessionMemberRole();
    const { microsites, micrositesLoaded, activeMicrosite, micrositeBrandingLoading } = useMicrosite();
    const scope = JSON.stringify([
        location.key, location.pathname, location.search, branding?.id,
        memberInfo?.tenant_id, memberInfo?.id, memberInfo?.role_id, memberRole?.id,
        activeMicrosite?.id, activeMicrosite?.home_slug,
    ]);
    // No route key here: this identifies compatible *presentation*, not a
    // destination authorization. Closing any trust boundary discards it.
    const shellScope = authResolved && sessionValidated && roleStatus === 'ready'
        && !brandingLoading && micrositesLoaded && !micrositeBrandingLoading
        && !activeMicrosite && memberInfo?.id
        ? JSON.stringify([branding?.id, memberInfo.tenant_id, memberInfo.id,
            memberInfo.role_id, memberRole?.id, sessionRoleSnapshot?.session_key])
        : null;

    const routes = (
                <>
                
                    <Route path="/" element={<HomePageRedirect />} />
                
                
                <Route path="/Events" element={<Events />} />
                
                <Route path="/Home" element={<HomePageRedirect />} />
                <Route path="/home" element={<HomePageRedirect />} />
                
                <Route path="/EventDetails" element={<EventDetails />} />
                <Route path="/EventReservation" element={<EventReservation />} />
                <Route path="/events/:eventSlug" element={<EventDetails />} />
                
                <Route path="/BuyProgramTickets" element={<BuyProgramTickets />} />
                
                {/* VerifyMagicLink route removed - using password auth */}
                {/* TestLogin routes removed - no longer needed */}
                
                <Route path="/Login" element={<SmartLoginRoute />} />
                <Route path="/login" element={<SmartLoginRoute />} />
                <Route path="/auth/login" element={<SmartLoginRoute />} />
                
{/* Signup routes moved outside Layout - see StandaloneRoutes */}
                
                <Route path="/ResetPassword" element={<ResetPassword />} />
                <Route path="/reset-password" element={<ResetPassword />} />
                <Route path="/auth/reset-password" element={<ResetPassword />} />
                
                <Route path="/Balances" element={<Balances />} />
                
                <Route path="/Dashboard" element={<Dashboard />} />
                <Route path="/workspace-guide" element={<GettingStarted />} />
                <Route path="/cpdpoints" element={<CpdPoints />} />
                <Route path="/CpdPoints" element={<CpdPoints />} />
                <Route path="/sales" element={<Navigate to="/sales/dashboard" replace />} />
                <Route path="/sales/dashboard" element={<Sales destination="dashboard" />} />
                <Route path="/sales/pipeline" element={<Sales destination="pipeline" />} />
                <Route path="/sales/opportunities" element={<Sales destination="opportunities" />} />
                <Route path="/sales/opportunities/:id" element={<Sales destination="opportunities" />} />
                <Route path="/sales/quotes" element={<Sales destination="quotes" />} />
                <Route path="/sales/quotes/:id" element={<Sales destination="quotes" />} />
                <Route path="/sales/catalogue" element={<Sales destination="catalogue" />} />
                <Route path="/sales/products" element={<Sales destination="products" />} />
                <Route path="/sales/bundles" element={<Sales destination="bundles" />} />
                <Route path="/sales/tasks" element={<Sales destination="tasks" />} />
                <Route path="/sales/reports" element={<Sales destination="reports" />} />
                <Route path="/sales/settings" element={<Sales destination="settings" />} />
                <Route path="/sales/allocations/:allocationId" element={<EventAllocationManager />} />
                <Route path="/sales/:destination" element={<Sales />} />
                <Route path="/sales/:destination/:id" element={<Sales />} />
                <Route path="/sales/*" element={<Sales />} />
                
                <Route path="/MemberDemo" element={<MemberDemo />} />
                
                <Route path="/BnmsMemberDemo" element={<BnmsMemberDemo />} />
                
                <Route path="/AespMemberDemo" element={<AespMemberDemo />} />
                
                <Route path="/UnpackedInternationalEmployability" element={<UnpackedInternationalEmployability />} />
                
                <Route path="/Articles" element={<Articles />} />
                {/* Author listing routes for every article alias - see @shared/articleAliases.js */}
                {BUILTIN_ARTICLE_ALIASES.map((alias) => (
                  <Route key={`${alias}-author`} path={`/${alias}/author/:authorHandle`} element={<Articles />} />
                ))}
                
                <Route path="/ArticleEditor" element={<ArticleEditor />} />
                <Route path="/articleeditor" element={<ArticleEditor />} />
                
                <Route path="/ArticleView" element={<ArticleView />} />
                <Route path="/galleries" element={<GalleryDirectory />} />
                <Route path="/GalleryDirectory" element={<GalleryDirectory />} />
                <Route path="/gallery/:slug" element={<GalleryView />} />
                
                <Route path="/PublicAbout" element={<PublicAbout />} />
                
                <Route path="/PublicContact" element={<PublicContact />} />
                
                <Route path="/PublicEvents" element={<PublicEvents />} />
                
                <Route path="/RoleManagement" element={<RoleManagement />} />
                
                <Route path="/RoleAccessConfigManagement" element={<RoleAccessConfigManagement />} />
                
                <Route path="/MemberRoleAssignment" element={<MemberRoleAssignment />} />
                
                <Route path="/TeamMemberManagement" element={<TeamMemberManagement />} />
                
                <Route path="/DiscountCodeManagement" element={<DiscountCodeManagement />} />
                
                <Route path="/VoucherManagement" element={<VoucherManagement />} />
                
                <Route path="/MonthlyFinanceReport" element={<MonthlyFinanceReport />} />

                <Route path="/MembershipPaymentReport" element={<MembershipPaymentReport />} />
                <Route path="/StripePayoutReport" element={<StripePayoutReport />} />
                <Route path="/NMCMembershipReport" element={<NMCMembershipReport />} />
                
                <Route path="/DirectDebitAdmin" element={<DirectDebitAdmin />} />
                
                <Route path="/TrainingFundManagement" element={<TrainingFundManagement />} />
                
                <Route path="/WorkflowManagement" element={<WorkflowManagement />} />
                
                <Route path="/EmailTemplateManagement" element={<EmailTemplateManagement />} />
                
                <Route path="/EmailPlaceholders" element={<EmailPlaceholders />} />
                <Route path="/emailplaceholders" element={<EmailPlaceholders />} />
                
                <Route path="/MyTickets" element={<MyTickets />} />
                <Route path="/waitingList" element={<WaitingList />} />
                
                <Route path="/MyBookings" element={<MyBookings />} />
                
                <Route path="/EventSettings" element={<EventSettings />} />
                <Route path="/EventFunnels" element={<EventFunnels />} />
                
                <Route path="/Bookings" element={<Bookings />} />
                
                <Route path="/CancellationRequests" element={<CancellationRequests />} />
                
                <Route path="/booking-agents" element={<BookingAgentsManagement />} />
                
                <Route path="/TourManagement" element={<TourManagement />} />
                
                <Route path="/History" element={<History />} />
                
                <Route path="/TicketSalesAnalytics" element={<TicketSalesAnalytics />} />
                <Route path="/PendingPurchaseOrdersReport" element={<PendingPurchaseOrdersReport />} />
                <Route path="/EventRegistrationReport" element={<EventRegistrationReport />} />
                <Route path="/PublicInvoicePoReport" element={<PublicInvoicePoReport />} />
                <Route path="/ComplimentaryMembershipReport" element={<ComplimentaryMembershipReport />} />
                <Route path="/EventBudgetReport" element={<EventBudgetReport />} />
                <Route path="/FormConversionReport" element={<FormConversionReport />} />
                <Route path="/SurveyReports" element={<SurveyReports />} />
                <Route path="/OrganisationEngagementReport" element={<OrganisationEngagementReport />} />
                <Route path="/MembershipTierManagement" element={<MembershipTierManagement />} />
                <Route path="/MembershipSettings" element={<MembershipSettings />} />
                <Route path="/MembershipFees" element={<MembershipFees />} />
                <Route path="/FundraisingManagement" element={<FundraisingManagement />} />
                <Route path="/CampaignEdit/:id" element={<CampaignEdit />} />
                
                <Route path="/Resources" element={<Resources />} />
                
                <Route path="/PublicResources" element={<PublicResources />} />
                
                <Route path="/ResourceSettings" element={<ResourceSettings />} />
                
                <Route path="/ResourceManagement" element={<ResourceManagement />} />
                
                <Route path="/FileManagement" element={<FileManagement />} />
                
                <Route path="/TagManagement" element={<TagManagement />} />
                
                <Route path="/JobBoard" element={<JobBoard />} />
                
                <Route path="/JobDetails" element={<JobDetails />} />
                
                <Route path="/PostJob" element={<PostJob />} />
                
                <Route path="/JobPostSuccess" element={<JobPostSuccess />} />
                
                {MEMBERSHIP_RETURN_ROUTES.map((route) => {
                    const ReturnPage = route.pageName === "DirectDebitReturn" ? DirectDebitReturn : MonthlyCardReturn;
                    return <Route key={route.path} path={route.path} element={<ReturnPage outcome={route.outcome} />} />;
                })}
                
                <Route path="/JobBoardSettings" element={<JobBoardSettings />} />
                
                <Route path="/JobPostingManagement" element={<JobPostingManagement />} />
                
                <Route path="/MyJobPostings" element={<MyJobPostings />} />
                
                <Route path="/PageBannerManagement" element={<PageBannerManagement />} />
                <Route path="/pagebannermanagement" element={<PageBannerManagement />} />
                
                <Route path="/IEditPageManagement" element={<IEditPageManagement />} />
                
                <Route path="/IEditTemplateManagement" element={<IEditTemplateManagement />} />
                
                <Route path="/IEditPageEditor" element={<IEditPageEditor />} />
                
                <Route path="/CanvasPageEditor" element={<CanvasPageEditor />} />
                <Route path="/CanvasFooterManagement" element={<CanvasFooterManagement />} />
                <Route path="/CanvasFooterEditor" element={<CanvasFooterEditor />} />
                <Route path="/PopupManagement" element={<PopupManagement />} />
                <Route path="/CanvasPopupEditor" element={<CanvasPopupEditor />} />
                
                <Route path="/testpage" element={<testpage />} />
                
                <Route path="/NavigationManagement" element={<NavigationManagement />} />
                
                <Route path="/MicrositeManagement" element={<MicrositeManagement />} />
                
                <Route path="/about-me" element={<Preferences />} />
                <Route path="/AboutMe" element={<Preferences />} />
                <Route path="/Preferences" element={<Preferences />} />
                <Route path="/preferences" element={<Preferences />} />
                
                <Route path="/PublicArticles" element={<PublicArticles />} />
                
                <Route path="/MemberHandleManagement" element={<MemberHandleManagement />} />
                
                <Route path="/ButtonElements" element={<ButtonElements />} />
                
                <Route path="/ButtonStyleManagement" element={<ButtonStyleManagement />} />
                
                <Route path="/BorderRadiusSettings" element={<BorderRadiusSettings />} />
                
                <Route path="/AwardManagement" element={<AwardManagement />} />
                <Route path="/awards" element={<Awards />} />
                <Route path="/judging" element={<Judging />} />
                <Route path="/award-applications" element={<AwardApplications />} />
                <Route path="/award-certificate" element={<AwardCertificate />} />
                <Route path="/award-application" element={<AwardApplication />} />
                <Route path="/BadgeManagement" element={<BadgeManagement />} />
                
                <Route path="/Team" element={<Team />} />
                
                <Route path="/MemberDirectory" element={<MemberDirectory />} />
                
                <Route path="/WallOfFameManagement" element={<WallOfFameManagement />} />
                
                <Route path="/DynamicPage" element={<DynamicPage />} />
                
                <Route path="/sharon" element={<sharon />} />
                
                <Route path="/content" element={<content />} />
                
                <Route path="/icontent" element={<icontent />} />
                
                <Route path="/ViewPage" element={<ViewPage />} />
                
                <Route path="/ParamTest" element={<ParamTest />} />
                
                <Route path="/TeamInviteSettings" element={<TeamInviteSettings />} />
                
                <Route path="/OrganisationDirectory" element={<OrganisationDirectory />} />
                <Route path="/OrganisationDirectory/members/:organizationId" element={<OrganisationDirectoryMembers />} />
                
                <Route path="/organisations/:id" element={<OrganisationsList />} />
                <Route path="/organisations" element={<OrganisationsList />} />
                <Route path="/OrganisationGroups" element={<OrganisationGroups />} />
                <Route path="/OrganisationGroups/:id" element={<OrganisationGroups />} />
                
                {/* Members list + detail, reachable at every built-in alias
                    (see @shared/memberAliases.js). /members always works. */}
                {BUILTIN_MEMBER_ALIASES.map((alias) => (
                  <Route key={`${alias}-detail`} path={`/${alias}/:id`} element={<MemberDetail />} />
                ))}
                {BUILTIN_MEMBER_ALIASES.map((alias) => (
                  <Route key={`${alias}-list`} path={`/${alias}`} element={<MembersList />} />
                ))}
                
                <Route path="/FloaterManagement" element={<FloaterManagement />} />
                
                <Route path="/FormManagement" element={<FormManagement />} />
                
                <Route path="/FormBuilder" element={<FormBuilder />} />
                
                <Route path="/FormView" element={<FormView />} />
                <Route path="/forms/:slug" element={<ProfileAffiliationFormRoute />} />
                <Route path="/MembershipChange" element={<MembershipChange />} />
                <Route path="/survey/:token" element={<SurveyAssignmentRoute />} />
                
                <Route path="/MemberDirectorySettings" element={<MemberDirectorySettings />} />
                
                <Route path="/FormSubmissions" element={<FormSubmissions />} />
                
                <Route path="/FormSubmission/:submissionId" element={<FormSubmissionView />} />
                
                <Route path="/FormSettings" element={<FormSettings />} />
                
                <Route path="/DueDiligenceDashboard" element={<DueDiligenceDashboard />} />
                <Route path="/DueDiligenceConfig" element={<DueDiligenceConfig />} />
                <Route path="/ReviewSubmission" element={<ReviewSubmission />} />
                <Route path="/DueDiligenceReports" element={<DueDiligenceReports />} />
                
                <Route path="/BriefManagement" element={<BriefManagement />} />
                <Route path="/BriefDetail" element={<BriefDetail />} />
                <Route path="/BriefSettings" element={<BriefSettings />} />
                <Route path="/ExternalWriters" element={<ExternalWriters />} />
                <Route path="/external-writers" element={<ExternalWriters />} />

                <Route path="/PhotoGalleries" element={<PhotoGalleries />} />
                
                <Route path="/Forum" element={<Forum />} />
                <Route path="/Inbox" element={<Inbox />} />
                <Route path="/inbox" element={<Inbox />} />
                <Route path="/ForumThread" element={<ForumThread />} />
                <Route path="/ForumManagement" element={<ForumManagement />} />
                
                <Route path="/NewsEditor" element={<NewsEditor />} />
                
                <Route path="/NewsView" element={<NewsView />} />
                
                <Route path="/News" element={<News />} />
                
                <Route path="/PublicNews" element={<PublicNews />} />
                
                <Route path="/NewsSettings" element={<NewsSettings />} />
                
                <Route path="/news-preview/:id" element={<NewsPreview />} />
                
                <Route path="/article-preview/:id" element={<ArticlePreview />} />
                <Route path="/shared-reports/:token" element={<SharedCustomObjectReport />} />
                <Route path="/internal-reports/:objectId/:reportId" element={<InternalReportPortalRoute />} />
                
                <Route path="/DataExport" element={<DataExport />} />
                <Route path="/ImportManager" element={<ImportManager />} />
                
                <Route path="/SiteMap" element={<SiteMap />} />
                
                <Route path="/Support" element={<Support />} />
                
                <Route path="/Help" element={<Help />} />
                <Route path="/help/:slug" element={<HelpArticleView />} />
                
                <Route path="/SupportManagement" element={<SupportManagement />} />
                
                <Route path="/PortalNavigationManagement" element={<PortalNavigationManagement />} />
                
                <Route path="/MobileNavigationManagement" element={<MobileNavigationManagement />} />
                
                <Route path="/CategoryManagement" element={<CategoryManagement />} />
                
                <Route path="/MemberGroupManagement" element={<MemberGroupManagement />} />
                <Route path="/MemberGroupSettings" element={<MemberGroupSettings />} />
                
                <Route path="/MemberGroups" element={<MemberGroups />} />
                
                <Route path="/MemberGroupDetail" element={<MemberGroupDetail />} />
                
                <Route path="/VolunteerBoard" element={<VolunteerBoard />} />
                
                <Route path="/GroupEmail" element={<GroupEmail />} />
                
                <Route path="/GroupProjects" element={<GroupProjects />} />
                
                <Route path="/GroupEvents" element={<GroupEvents />} />
                
                <Route path="/ArticlesSettings" element={<ArticlesSettings />} />
                
                <Route path="/GuestWriterManagement" element={<GuestWriterManagement />} />
                
                <Route path="/SpeakerManagement" element={<SpeakerManagement />} />
                <Route path="/SponsorManagement" element={<SponsorManagement />} />
                
                <Route path="/CardDeckManagement" element={<CardDeckManagement />} />
                
                <Route path="/OrganisationDirectorySettings" element={<OrganisationDirectorySettings />} />
                
                <Route path="/InstalledFonts" element={<InstalledFonts />} />
                
                <Route path="/PortalMenuManagement" element={<PortalMenuManagement />} />
                <Route path="/CPDCertificateTemplates" element={<CPDCertificateTemplates />} />
                <Route path="/CPDCertificateTemplates/:templateId" element={<CPDCertificateTemplates />} />
                <Route path="/learning" element={<Navigate to="/learning/overview" replace />} />
                <Route path="/learning/overview" element={<LearningOverview />} />
                <Route path="/learning/courses" element={<LearningCourses />} />
                <Route path="/learning/courses/:courseId" element={<LearningCourseEditor />} />
                <Route path="/learning/learners" element={<LearningLearners />} />
                <Route path="/learning/settings" element={<LearningSettings />} />
                <Route path="/courses" element={<CourseCatalogue />} />
                <Route path="/courses/:slugOrId" element={<CourseDetail />} />
                <Route path="/my-learning" element={<MyLearning />} />
                <Route path="/my-learning/courses/:courseId" element={<CoursePlayer />} />
                <Route path="/my-learning/courses/:courseId/lessons/:lessonId" element={<CoursePlayer />} />
                <Route path="/BadgeTemplates" element={<BadgeTemplates />} />
                <Route path="/BadgeTemplates/:templateId" element={<BadgeTemplates />} />
                <Route path="/PrintStations" element={<PrintStations />} />
                
                <Route path="/MemberGroupAssignmentReport" element={<MemberGroupAssignmentReport />} />
                
                <Route path="/MemberGroupInviteReport" element={<MemberGroupInviteReport />} />
                
                <Route path="/MemberGroupClassificationReport" element={<MemberGroupClassificationReport />} />
                
                <Route path="/TeamEngagementReport" element={<TeamEngagementReport />} />
                
                <Route path="/MemberGroupGuestManagement" element={<MemberGroupGuestManagement />} />
                
                <Route path="/TeamSettings" element={<TeamSettings />} />
                
                <Route path="/PreferenceSettings" element={<PreferenceSettings />} />
                
                <Route path="/CustomFieldsAdmin" element={<CustomFieldsAdmin />} />
                <Route path="/MemberLifecycle" element={<MemberLifecycle />} />
                <Route path="/CustomObjectsAdmin" element={<CustomObjectsAdmin />} />
                <Route path="/CustomObjectsAdmin/:objectId" element={<CustomObjectDetail />} />
                <Route path="/CustomObjectsAdmin/:objectId/records" element={<CustomObjectRecordList />} />
                <Route path="/CustomObjectsAdmin/:objectId/records/new" element={<CustomObjectRecordForm />} />
                <Route path="/CustomObjectsAdmin/:objectId/records/:recordId" element={<CustomObjectRecordDetail />} />
                <Route path="/CustomObjectsAdmin/:objectId/records/:recordId/edit" element={<CustomObjectRecordForm />} />
                
                <Route path="/ZoomWebinarProvisioning" element={<ZoomWebinarProvisioning />} />
                
                <Route path="/CreateEvent" element={<CreateEvent />} />
                
                <Route path="/EditEvent" element={<EditEvent />} />
                
                <Route path="/PageVisibilitySettings" element={<PageVisibilitySettings />} />
                
                <Route path="/CommunicationsManagement" element={<CommunicationsManagement />} />
                
                <Route path="/EmailCampaignEdit/:id" element={<EmailCampaignEdit />} />
                
                <Route path="/MyOrganisation" element={<MyOrganisation />} />
                
                <Route path="/OrganisationPreferences" element={<OrganisationPreferences />} />
                
                <Route path="/MemberPreferences" element={<MemberPreferences />} />
                
                <Route path="/MemberRoleReport" element={<MemberRoleReport />} />
                
                <Route path="/DynamicDirectoryManagement" element={<DynamicDirectoryManagement />} />
                
                <Route path="/directory/:slug" element={<DynamicDirectoryView />} />
                <Route path="/directory/:slug/members/:organizationId" element={<OrganisationDirectoryMembers dynamic />} />
                
                <Route path="/RedirectManagement" element={<RedirectManagement />} />
                
                <Route path="/ProjectBoards" element={<ProjectBoards />} />
                <Route path="/ProjectBoard/:id" element={<ProjectBoard />} />
                
                <Route path="/ReportsDashboard" element={<ReportsDashboard />} />
                <Route path="/AIReports" element={<AIReports />} />
                <Route path="/AccessibilityAudits" element={<AccessibilityAudits />} />
                <Route path="/CanvasLinksManager" element={<CanvasLinksManager />} />
                <Route path="/EventCheckIn" element={<EventCheckIn />} />
                <Route path="/EventCheckInDashboard" element={<EventCheckInDashboard />} />
                <Route path="/EventsMessaging" element={<EventsMessaging />} />
                <Route path="/EventAnnouncements" element={<EventAnnouncements />} />
                
                <Route path="/CreateComplexEvent" element={<CreateComplexEvent />} />
                <Route path="/PublicComplexEvents" element={<PublicComplexEvents />} />
                <Route path="/ComplexEventDetail" element={<ComplexEventDetail />} />
                <Route path="/session-events/:eventSlug" element={<ComplexEventDetail />} />
                
                <Route path="/DomainSettings" element={<DomainSettings />} />
                <Route path="/domain-settings" element={<DomainSettings />} />
                
                <Route path="/search" element={<SearchResults />} />
                <Route path="/Search" element={<SearchResults />} />
                
                {/* Folder-based article URLs: /{basePath}/{authorHandle}/{slug} */}
                {/* Aliases come from the shared list in @shared/articleAliases.js */}
                {BUILTIN_ARTICLE_ALIASES.map((alias) => (
                  <Route key={alias} path={`/${alias}/:authorHandle/:articleSlug`} element={<ArticleView />} />
                ))}
                
                {/* /auth/verify route removed - using password auth */}
                
                {/* Dynamic CMS pages - catch-all route for IEdit pages by slug */}
                <Route path="/:slug" element={<DynamicPage />} />

                {/* Task #2629: microsite-scoped full results page. Registered
                    before the generic /{prefix}/{slug} microsite page route so
                    "search" is treated as the results page, not a page slug.
                    Rendering under the microsite prefix lets MicrositeContext
                    (which keys off the first path segment) paint the microsite
                    theme/chrome, and SearchResults reads the scope from the
                    route params. */}
                <Route path="/:micrositePrefix/search" element={<SearchResults />} />
                <Route path="/:micrositePrefix/Search" element={<SearchResults />} />

                {/* Task #2426: microsite pages at /{prefix}/{slug}. DynamicPage
                    validates the prefix against the tenant's active microsites
                    and renders not-found for unknown two-segment URLs. */}
                <Route path="/:micrositePrefix/:slug" element={<DynamicPage />} />

                {/* Catch-all for multi-segment URLs that don't match any route above */}
                <Route path="/*" element={<CatchAllNotFound />} />
                </>
    );
    // Classify the actual matched route, not its last path segment (a
    // microsite page may have the same slug as a built-in portal route).
    const matches = matchRoutes(createRoutesFromChildren(routes), location);
    const pageComponent = matches?.at(-1)?.route.element?.type;
    const pageOwned = [DynamicPage, ViewPage, HomePageRedirect, SmartLoginRoute, AwardApplication, MemberGroupDetail].includes(pageComponent)
        || (pageComponent === FormView && new URLSearchParams(location.search).has('externalApplicant'));
    const currentPage = resolveRoutePageName({
        pathPageName: pageComponent === DynamicPage ? '_DynamicPage' : _getCurrentPage(location.pathname, quoteNaming),
        component: pageComponent,
        routePath: matches?.at(-1)?.route.path,
        componentPageNames: ROUTE_COMPONENT_PAGE_NAMES,
        dynamicComponents: DYNAMIC_ROUTE_COMPONENTS,
        retainDynamicComponents: HYBRID_ROUTE_COMPONENTS,
    });
    const navigationScope = JSON.stringify([
        window.location.host, getTenantSlugFromLocation(), branding?.id,
        authResolved, sessionValidated, memberInfo?.id, memberInfo?.tenant_id,
        memberInfo?.role_id, memberRole, sessionRoleSnapshot?.session_key,
    ]);
    const resolvePublicDestination = pathname => {
        const match = matchRoutes(createRoutesFromChildren(routes), { pathname })?.at(-1);
        if (match?.route.element?.type !== DynamicPage) return null;
        const { slug, micrositePrefix } = match.params;
        const home = !micrositePrefix
            ? microsites.find(site => site.path_prefix === slug?.toLowerCase()) : null;
        return getEarlyPublicPageRequest({ slug, routeMicrositePrefix: micrositePrefix, micrositeHome: home });
    };
    return (
        <PublicPageNavigationProvider scope={navigationScope}
            enabled={!brandingLoading && authResolved && micrositesLoaded && !micrositeBrandingLoading}
            resolveDestination={resolvePublicDestination}>
        <RouteLayoutProvider scope={scope} shellScope={shellScope} pageOwned={pageOwned}
            prerequisitesReady={!brandingLoading && authResolved && micrositesLoaded && !micrositeBrandingLoading}>
            <ScrollToTop />
            <Layout currentPageName={currentPage}>
                <RouteLoadingBoundary resetKey={location.pathname}>
                    <Routes>{routes}</Routes>
                </RouteLoadingBoundary>
            </Layout>
        </RouteLayoutProvider>
        </PublicPageNavigationProvider>
    );
}

function StandaloneRoutes() {
    return (
        <Routes>
            <Route path="/signup" element={<TenantSignup />} />
            <Route path="/shared-reports/:token" element={<SharedCustomObjectReport />} />
            <Route path="/Signup" element={<TenantSignup />} />
            <Route path="/register" element={<TenantSignup />} />
            <Route path="/signup-verify" element={<SignupVerify />} />
            <Route path="/embed/form/:slug" element={<EmbedForm />} />
            <Route path="/embed/resource/:identifier" element={<EmbedResource />} />
            <Route path="/embed/event/:identifier" element={<EmbedEvent />} />
            <Route path="/embed/alternative-signer" element={<EmbedAlternativeSigner />} />
            <Route path="/donate/:token" element={<DonatePage />} />
            <Route path="/fundraise/:slug" element={<CampaignRegisterPage />} />
            <Route path="/fundraiser/login" element={<FundraiserLoginPage />} />
            <Route path="/fundraiser/dashboard" element={<FundraiserDashboardPage />} />
            <Route path="/campaigns" element={<CampaignsPage />} />
            <Route path="/membership-fees/:token" element={<MembershipFeePage />} />
            <Route path="/submit-po/:token" element={<SubmitPOPage />} />
            <Route path="/quote/:token" element={<PublicSalesQuote />} />
            <Route path="/sales-ticket-registration" element={<PublicSalesTicketRegistration />} />
            <Route path="/group-booking/:token" element={<GroupBookingPage />} />
            <Route path="/guest-approval/:token" element={<GuestApprovalPage />} />
            <Route path="/waiting-list-removal/:token" element={<WaitingListRemovalPage />} />
            <Route path="/group-role-invite/:token" element={<MemberGroupRoleInvitePage />} />
            <Route path="/team-invite/:token" element={<TeamInvitePage />} />
            <Route path="/dd-setup/:token" element={<DirectDebitInvitationPage />} />
            <Route path="/dd-migrate/:token" element={<DirectDebitMigrationPage />} />
            <Route path="/EventDetails" element={<EventDetails />} />
            <Route path="/EventReservation" element={<EventReservation />} />
            <Route path="/events/:eventSlug" element={<EventDetails />} />
            <Route path="/ComplexEventDetail" element={<ComplexEventDetail />} />
            <Route path="/session-events/:eventSlug" element={<ComplexEventDetail />} />
            <Route path="/book/:slug" element={<PublicBooking />} />
            <Route path="/email-preferences" element={<EmailPreferences />} />
            <Route path="/CaseStudyUpload" element={<CaseStudyUpload />} />
            <Route path="/casestudyupload" element={<CaseStudyUpload />} />
        </Routes>
    );
}

// The old member edit screen is retired; editing happens on the member record.
function OldMemberEditAddress() {
    const [searchParams] = useSearchParams();
    const id = searchParams.get('id');
    return <Navigate to={id ? `/members/${encodeURIComponent(id)}` : '/members'} replace />;
}

// Login and the setup wizard are full screen; every other page sits in AdminShell.
function adminRoutes() {
    return (
        <>
            {/* Retired pages. isAdminPage names them so that they reach this table. */}
            <Route path="/AdminSetup" element={<Navigate to="/admin/settings" replace />} />
            <Route path="/AdminMemberEdit" element={<OldMemberEditAddress />} />
            <Route element={<AdminFullScreen />}>
                <Route path="/admin/login" element={<AdminLogin />} />
                <Route path="/admin/setup-password" element={<AdminLogin />} />
                <Route path="/admin/onboarding" element={<OnboardingWizard />} />
            </Route>
            <Route element={<AdminShell />}>
                <Route path="/admin/dashboard" element={<AdminDashboard />} />
                <Route path="/admin/settings" element={<AdminSettings />} />
                <Route path="/admin/branding" element={<AdminBranding />} />
                <Route path="/admin/lmic-countries" element={<AdminLmicCountries />} />
                <Route path="/admin/domains" element={<AdminDomains />} />
                <Route path="/admin/team" element={<AdminTeam />} />
                <Route path="/admin/email-logs" element={<AdminEmailLogs />} />
                <Route path="/admin/scheduled-tasks" element={<AdminScheduledTasks />} />
                <Route path="/admin/payment-attention" element={<AdminPaymentAttention />} />
                <Route path="/admin/integrations" element={<AdminIntegrations />} />
                <Route path="/admin/zoho-crm-sync" element={<AdminZohoCrmSync />} />
                <Route path="/admin/plan-usage" element={<PlanUsage />} />
                <Route path="/admin/launch-workshop" element={<AdminLaunchWorkshop />} />
                <Route path="/admin/organisation-details" element={<OrganisationDetails />} />
                <Route path="/admin/ai-design-studio" element={<AiDesignStudio />} />
                <Route path="/admin/help" element={<AdminHelp />} />
                <Route path="/admin/help/:slug" element={<AdminHelpArticle />} />
                <Route path="/admin/support" element={<AdminSupport />} />
                <Route path="/admin/support/:ticketId" element={<AdminSupportTicket />} />
                <Route path="/admin" element={<AdminDashboard />} />
            </Route>
        </>
    );
}

function AdminRoutes() {
    return <Routes>{adminRoutes()}</Routes>;
}

function PlatformRoutes() {
    return (
        <Routes>
            <Route path="/platform/setup" element={<PlatformSetup />} />
            <Route path="/platform/login" element={<PlatformLogin />} />
            <Route path="/platform/admin" element={<PlatformAdmin />} />
            <Route path="/platform" element={<PlatformAdmin />} />
        </Routes>
    );
}

function isRootDomain() {
    const hostname = window.location.hostname;
    return isSalesDomain(hostname) ||
           hostname === 'iconn.app' || 
           hostname === 'www.iconn.app' ||
           // Preview of the sales page away from the live domain.
           (hostname === 'localhost' || hostname === 'dev.iconn.app' || hostname.endsWith('.replit.dev'))
               && /^\/(iconnect|saas|yourmembership-alternative|case-studies|aire)(\/|$)/i.test(window.location.pathname);
}

// Links shared before a page moved.
function OldAddress({ from, to }) {
    const { pathname, search, hash } = useLocation();
    return <Navigate to={to + pathname.slice(from.length) + search + hash} replace />;
}

function SaasRoutes() {
    return (
        <Routes>
            <Route path="/" element={<SaasLanding />} />
            <Route path="/iconnect/launch-workshop" element={<LaunchWorkshop />} />
            <Route path="/iconnect/yourmembership-alternative" element={<YourMembershipAlternative />} />
            <Route path="/yourmembership-alternative" element={<OldAddress from="/yourmembership-alternative" to="/iconnect/yourmembership-alternative" />} />
            <Route path="/iconnect/case-studies" element={<CaseStudies />} />
            <Route path="/iconnect/case-studies/:slug" element={<CaseStudies />} />
            <Route path="/case-studies/*" element={<OldAddress from="/case-studies" to="/iconnect/case-studies" />} />
            <Route path="/iconnect/book-demo" element={<BookDemo />} />
            <Route path="/iconnect/privacy" element={<SalesPrivacy />} />
            <Route path="/aire/support" element={<AireSupport />} />
            <Route path="/aire/privacy" element={<AireLegal />} />
            <Route path="/aire/terms" element={<AireLegal page="terms" />} />
            <Route path="/iconnect/platform" element={<SalesPlatform />} />
            <Route path="/iconnect/launch-partnership" element={<SalesPartnership />} />
            <Route path="/iconnect/pricing" element={<SalesPricing />} />
            <Route path="/iconnect/commercial" element={<SalesCommercial />} />
            <Route path="/iconnect/solutions" element={<Solutions />} />
            <Route path="/iconnect/signature" element={<BespokeEnquiry />} />
            <Route path="/iconnect/bespoke" element={<OldAddress from="/iconnect/bespoke" to="/iconnect/signature" />} />
            <Route path="/saas/*" element={<OldAddress from="/saas" to="/iconnect" />} />
            {adminRoutes()}
            <Route path="/platform/setup" element={<PlatformSetup />} />
            <Route path="/platform/login" element={<PlatformLogin />} />
            <Route path="/platform/admin" element={<PlatformAdmin />} />
            <Route path="/platform" element={<PlatformAdmin />} />
            <Route path="/signup" element={<TenantSignup />} />
            <Route path="/register" element={<TenantSignup />} />
            <Route path="/signup-verify" element={<SignupVerify />} />
            <Route path="/login" element={<Navigate to="/admin/login" replace />} />
            <Route path="*" element={<SaasLanding />} />
        </Routes>
    );
}

// For screens that live on another domain.
function LeaveFor({ to }) {
    useEffect(() => { window.location.replace(to); }, [to]);
    return null;
}

function AppRoutes() {
    const location = useLocation();

    // Capability links must not mount Layout or any member/CRM data providers.
    if (location.pathname.toLowerCase().startsWith('/shared-reports/')) {
        return <StandaloneRoutes />;
    }
    
    // Live signup is on isaasi.co.uk; accounts stay on iconn.app.
    const signupUrl = signupRedirect(window.location.hostname, location.pathname, location.search, location.hash);
    if (signupUrl) {
        return <LeaveFor to={signupUrl} />;
    }
    if (isSalesDomain(window.location.hostname) && isPlatformOnlyPath(location.pathname)) {
        return <LeaveFor to={`https://iconn.app${location.pathname}${location.search}${location.hash}`} />;
    }

    if (isRootDomain()) {
        return <SaasRoutes />;
    }
    
    const standalonePages = ['/signup', '/register', '/signup-verify', '/email-preferences', '/casestudyupload', '/quote/', '/sales-ticket-registration'];
    const isStandalonePage = standalonePages.some(path => 
        location.pathname.toLowerCase() === path.toLowerCase()
    );
    const isSharedReportPage = location.pathname.toLowerCase().startsWith('/shared-reports/');
    
    const isEmbedPage = location.pathname.toLowerCase().startsWith('/embed/');
    const isBookingPage = location.pathname.toLowerCase().startsWith('/book/');
    const isDonatePage = location.pathname.toLowerCase().startsWith('/donate/');
    const isFundraisePage = location.pathname.toLowerCase().startsWith('/fundraise/');
    const isFundraiserPage = location.pathname.toLowerCase().startsWith('/fundraiser/');
    const isMembershipFeePage = location.pathname.toLowerCase().startsWith('/membership-fees/');
    const isSubmitPoPage = location.pathname.toLowerCase().startsWith('/submit-po/');
    const isPublicQuotePage = location.pathname.toLowerCase().startsWith('/quote/');
    const isGroupBookingPage = location.pathname.toLowerCase().startsWith('/group-booking/');
    const isGuestApprovalPage = location.pathname.toLowerCase().startsWith('/guest-approval/')
      || location.pathname.toLowerCase().startsWith('/waiting-list-removal/');
    const isGroupRoleInvitePage = location.pathname.toLowerCase().startsWith('/group-role-invite/');
    const isTeamInvitePage = location.pathname.toLowerCase().startsWith('/team-invite/');
    const isDdSetupPage = location.pathname.toLowerCase().startsWith('/dd-setup/')
        || location.pathname.toLowerCase().startsWith('/dd-migrate/');
    const isCampaignsPage = location.pathname.toLowerCase() === '/campaigns';
    
    // Use window.location.search to reliably detect embed param (works even before routing)
    const hasEmbedParam = new URLSearchParams(window.location.search).get('embed') === 'true';
    
    // Whole segment only: a page such as /administration belongs to the portal.
    const isAdminPage = /^\/(admin|adminsetup|adminmemberedit)(\/|$)/i.test(location.pathname);
    const isPlatformPage = location.pathname.toLowerCase().startsWith('/platform');

    // Event iframes need the same session owner as full pages, without chrome.
    if (hasEmbedParam && ['EventDetails', 'ComplexEventDetail'].includes(_getCurrentPage(location.pathname))) {
        return <Layout currentPageName={_getCurrentPage(location.pathname)} authenticationOnly><StandaloneRoutes /></Layout>;
    }
    
    if (isStandalonePage || isSharedReportPage || isEmbedPage || isBookingPage || isDonatePage || isFundraisePage || isFundraiserPage || isMembershipFeePage || isSubmitPoPage || isPublicQuotePage || isGroupBookingPage || isGuestApprovalPage || isGroupRoleInvitePage || isTeamInvitePage || isDdSetupPage || isCampaignsPage || hasEmbedParam) {
        return <StandaloneRoutes />;
    }
    
    if (isPlatformPage) {
        return <PlatformRoutes />;
    }
    
    if (isAdminPage) {
        return <AdminRoutes />;
    }
    
    return (
        <ArticleUrlProvider>
            <MemberTerminologyProvider>
                <MicrositeProvider>
                    <DynamicMemberRedirector>
                        <PagesContent />
                    </DynamicMemberRedirector>
                </MicrositeProvider>
            </MemberTerminologyProvider>
        </ArticleUrlProvider>
    );
}

export default function Pages() {
    return (
        <Router>
            <LayoutProvider>
                <AppRouteBoundary />
                <PlanQuotaDialog />
            </LayoutProvider>
        </Router>
    );
}

// Keep the portal shell outside its inner Suspense boundary. Standalone/admin
// routes use this outer boundary; neither boundary wraps individual elements,
// whose type is used above to decide page-owned layout.
function AppRouteBoundary() {
    const location = useLocation();
    return (
        <RouteLoadingBoundary resetKey={location.pathname}>
            <PackageScreenGate>
                <AppRoutes />
            </PackageScreenGate>
        </RouteLoadingBoundary>
    );
}
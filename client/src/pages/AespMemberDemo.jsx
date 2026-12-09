import { useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import TenantCtaButton from "@/components/common/TenantCtaButton";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Calendar,
  MapPin,
  ArrowRight,
  Download,
  PlayCircle,
  ExternalLink,
  MessageCircle,
  Eye,
  Pin,
  Users,
  BookOpen,
  Layers,
  MessageSquare,
  ChevronRight,
  Leaf,
} from "lucide-react";
import { useTenantBranding } from "@/contexts/TenantBrandingContext";
import { createPageUrl } from "@/utils";

const SAMPLE_EVENTS = [
  {
    id: "e1",
    title: "AESP Annual Conference 2027: Delivering Credible Net Zero",
    date: "14–15 Apr 2027",
    location: "ICC Birmingham, UK",
    type: "Conference",
    typeBg: "#dcfce7",
    typeColor: "#166534",
    spotsLeft: 350,
    href: "/ComplexEventDetail?id=1d9f6d8f-5bf3-4bb2-b8d4-9cf487ace85d",
    image: "https://images.unsplash.com/photo-1540575467063-178a50c2df87?w=600&q=80",
  },
  {
    id: "e2",
    title: "Biodiversity Net Gain Masterclass: Metric & Habitat Delivery",
    date: "29 Apr 2027",
    location: "Online",
    type: "Masterclass",
    typeBg: "#fef3c7",
    typeColor: "#92400e",
    spotsLeft: 80,
    href: "/EventDetails?id=985187c8-73e1-405e-b2ff-6edb2d5cb988",
    image: "https://images.unsplash.com/photo-1441974231531-c6227db76b6e?w=600&q=80",
  },
  {
    id: "e3",
    title: "Scope 3 Emissions: Getting Started & Supplier Engagement",
    date: "13 May 2027",
    location: "London & Hybrid",
    type: "Workshop",
    typeBg: "#e0f2fe",
    typeColor: "#075985",
    spotsLeft: 45,
    href: "/EventDetails?id=522fad75-1c16-4782-975e-136d62f4445d",
    image: "https://images.unsplash.com/photo-1497366216548-37526070297c?w=600&q=80",
  },
];

const SAMPLE_RESOURCES = [
  {
    id: "r1",
    title: "AESP CPD Guidance & Chartered Portfolio Handbook",
    description:
      "Structured guidance on logging continuing professional development hours, reflective practice templates, and preparing for Chartered Environmentalist review.",
    type: "download",
    category: "Professional Standards",
    date: "Sep 2026",
  },
  {
    id: "r2",
    title: "Proportionate EIA Practice Note & Scoping Toolkit",
    description:
      "Practical scoping checklists and review frameworks to help environmental practitioners author clear, proportionate environmental statements.",
    type: "external_link",
    category: "Toolkits",
    date: "Aug 2026",
  },
  {
    id: "r3",
    title: "ESG Limited Assurance Readiness: Practitioner Walkthrough",
    description:
      "An on-demand briefing covering audit trails, data governance, and evidence packs for corporate sustainability reporting under ISSB and UK SRS.",
    type: "video",
    category: "Briefings",
    date: "Jul 2026",
  },
];

const SAMPLE_ARTICLES = [
  {
    id: "a1",
    title: "Biodiversity net gain, one year on: what the first schemes taught us",
    summary:
      "Ecologists and planning leads share lessons from early mandatory BNG applications, off-site habitat banks, and long-term 30-year management plans.",
    author: "Dr. Eleanor Vance",
    date: "18 Sep 2026",
    category: "Biodiversity",
    image: "https://images.unsplash.com/photo-1501854140801-50d01698950b?w=600&q=80",
  },
  {
    id: "a2",
    title: "Credible transition plans: separating strategy from wishful thinking",
    summary:
      "How sustainability teams are aligning capital allocation, interim science-based targets, and board governance to meet investor and regulatory scrutiny.",
    author: "Marcus Patel",
    date: "7 Sep 2026",
    category: "Climate Strategy",
    image: "https://images.unsplash.com/photo-1473341304170-971dccb5ac1e?w=600&q=80",
  },
  {
    id: "a3",
    title: "Catchment partnerships: what actually moves the needle on water quality",
    summary:
      "Case studies from UK river catchments showing where nature-based solutions, farm advice, and utility co-funding deliver measurable ecological recovery.",
    author: "Hannah Gallagher",
    date: "24 Aug 2026",
    category: "Water & Land",
    image: "https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=600&q=80",
  },
];

const SAMPLE_THREADS = [
  {
    id: "t1",
    title: "Mandatory BNG off-site unit pricing — what are members seeing across regional habitat banks?",
    author: "C. Whittaker",
    replies: 27,
    views: 214,
    lastActivity: "1h ago",
    pinned: true,
  },
  {
    id: "t2",
    title: "Scope 3 Category 1 purchased goods: moving from spend-based to supplier-specific factors",
    author: "S. Okonkwo",
    replies: 19,
    views: 156,
    lastActivity: "4h ago",
    pinned: false,
  },
  {
    id: "t3",
    title: "Chartered Environmentalist interview prep — anyone forming a Q4 peer study group?",
    author: "L. Drummond",
    replies: 15,
    views: 128,
    lastActivity: "1d ago",
    pinned: false,
  },
  {
    id: "t4",
    title: "Preparing sustainability data for limited assurance: lessons from first-year audits",
    author: "A. Kowalski",
    replies: 23,
    views: 192,
    lastActivity: "2d ago",
    pinned: false,
  },
];

const AVATAR_COLOURS = [
  { bg: "bg-emerald-100 dark:bg-emerald-900/60", text: "text-emerald-800 dark:text-emerald-300" },
  { bg: "bg-teal-100 dark:bg-teal-900/60", text: "text-teal-800 dark:text-teal-300" },
  { bg: "bg-amber-100 dark:bg-amber-900/60", text: "text-amber-800 dark:text-amber-300" },
  { bg: "bg-lime-100 dark:bg-lime-900/60", text: "text-lime-800 dark:text-lime-300" },
  { bg: "bg-slate-200 dark:bg-slate-800", text: "text-slate-800 dark:text-slate-200" },
];

function avatarColour(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return AVATAR_COLOURS[Math.abs(hash) % AVATAR_COLOURS.length];
}

function initials(name) {
  const parts = name.trim().split(/\s+/);
  return parts.length >= 2
    ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
    : (parts[0][0] || "?").toUpperCase();
}

function ResourceIcon({ type }) {
  if (type === "download") return <Download className="w-4 h-4" />;
  if (type === "video") return <PlayCircle className="w-4 h-4" />;
  return <ExternalLink className="w-4 h-4" />;
}

function ResourceLabel({ type }) {
  if (type === "download") return "Download";
  if (type === "video") return "Watch";
  return "Visit";
}

function SectionHeader({ icon: Icon, title, linkLabel, linkTo, testPrefix }) {
  return (
    <div className="flex items-center justify-between gap-4 mb-6">
      <div className="flex items-center gap-3">
        <div className="p-2 rounded-md bg-[#174A3A]/10">
          <Icon className="w-5 h-5 text-[#174A3A]" />
        </div>
        <h2 className="text-xl font-semibold tracking-tight text-[#29332F]">{title}</h2>
      </div>
      {linkTo && (
        <Button
          variant="ghost"
          size="sm"
          className="text-[#174A3A] hover:bg-[#174A3A]/10"
          asChild
          data-testid={`button-${testPrefix}-see-all`}
        >
          <Link to={linkTo}>
            {linkLabel}
            <ChevronRight className="w-4 h-4 ml-1" />
          </Link>
        </Button>
      )}
    </div>
  );
}

export default function AespMemberDemo() {
  const { tenantSlug, branding, loading } = useTenantBranding();
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && tenantSlug && tenantSlug.toLowerCase() !== "aesp") {
      navigate(createPageUrl("Dashboard"), { replace: true });
    }
  }, [loading, tenantSlug, navigate]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-pulse text-muted-foreground">Loading…</div>
      </div>
    );
  }

  if (tenantSlug && tenantSlug.toLowerCase() !== "aesp") {
    return null;
  }

  const tenantName = branding?.name || "Association of Environmental & Sustainability Professionals";

  return (
    <div className="min-h-screen">
      {/* ── Hero ─────────────────────────────────────────── */}
      <section
        className="relative overflow-hidden"
        data-testid="section-hero"
      >
        <img
          src="https://images.unsplash.com/photo-1511497584788-876760111969?w=1600&q=80"
          alt=""
          aria-hidden="true"
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(135deg, rgba(23, 74, 58, 0.90) 0%, rgba(15, 51, 40, 0.80) 55%, rgba(41, 51, 47, 0.78) 100%)",
          }}
          aria-hidden="true"
        />
        <div className="relative max-w-6xl mx-auto px-6 py-16 md:py-24">
          <div className="max-w-2xl">
            <Badge
              variant="secondary"
              className="mb-4 bg-[#D5A642]/20 text-[#F5F6F2] border-[#D5A642]/50 no-default-hover-elevate no-default-active-elevate"
              data-testid="badge-member-portal"
            >
              <Leaf className="w-3.5 h-3.5 mr-1.5 text-[#D5A642]" />
              AESP Member Portal · Est. 1988
            </Badge>
            <h1 className="text-3xl md:text-5xl font-bold text-white leading-tight mb-4">
              Welcome to {tenantName}
            </h1>
            <p className="text-[#F5F6F2]/85 text-lg md:text-xl leading-relaxed mb-8">
              Advance your environmental and sustainability practice. Access
              technical guidance, log CPD, join specialist masterclasses, and
              collaborate with 6,500+ practitioners across the UK and beyond.
            </p>
            <div className="flex flex-wrap gap-3">
              <TenantCtaButton
                as="link"
                to={createPageUrl("Events")}
                size="lg"
                fallbackVariant="secondary"
                data-testid="button-hero-events"
              >
                <Calendar className="w-4 h-4 mr-2" />
                Browse Events
              </TenantCtaButton>
              <Button
                variant="outline"
                size="lg"
                className="bg-white/10 border-white/40 text-white hover:bg-white/20 hover:text-white"
                asChild
                data-testid="button-hero-resources"
              >
                <Link to={createPageUrl("Resources")}>
                  <BookOpen className="w-4 h-4 mr-2" />
                  Explore Resources
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* ── Stats strip ───────────────────────────────────── */}
      <section className="border-b border-[#8FAE98]/30 bg-white/80 backdrop-blur-sm" data-testid="section-stats">
        <div className="max-w-6xl mx-auto px-6 py-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6 text-center">
            {[
              { label: "Professional Members", value: "6,500+" },
              { label: "Years Advancing Standards", value: "38" },
              { label: "Technical Guides & CPD", value: "340+" },
              { label: "Community Discussions", value: "2,100+" },
            ].map(({ label, value }) => (
              <div key={label} data-testid={`stat-${label.toLowerCase().replace(/\s+/g, "-")}`}>
                <p className="text-2xl font-bold text-[#174A3A]">{value}</p>
                <p className="text-sm text-[#29332F]/70 mt-1">{label}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <div className="max-w-6xl mx-auto px-6 py-12 space-y-16">
        {/* ── Upcoming Events ────────────────────────────── */}
        <section data-testid="section-events">
          <SectionHeader
            icon={Calendar}
            title="Upcoming Events"
            linkLabel="All Events"
            linkTo={createPageUrl("Events")}
            testPrefix="events"
          />
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {SAMPLE_EVENTS.map((event) => (
              <Card
                key={event.id}
                className="overflow-hidden flex flex-col hover-elevate border-[#8FAE98]/30 bg-white/95"
                data-testid={`card-event-${event.id}`}
              >
                <div className="h-44 overflow-hidden bg-muted relative">
                  <img
                    src={event.image}
                    alt={event.title}
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/40 to-transparent" />
                  <Badge
                    className="absolute top-3 left-3 no-default-hover-elevate no-default-active-elevate"
                    style={{ backgroundColor: event.typeBg, color: event.typeColor, border: "none" }}
                    data-testid={`badge-event-type-${event.id}`}
                  >
                    {event.type}
                  </Badge>
                </div>
                <CardContent className="flex flex-col flex-1 pt-4 pb-5 gap-3">
                  <h3 className="font-semibold text-base leading-snug line-clamp-2 text-[#29332F]">
                    {event.title}
                  </h3>
                  <div className="space-y-1.5 text-sm text-muted-foreground">
                    <div className="flex items-center gap-2">
                      <Calendar className="w-3.5 h-3.5 shrink-0 text-[#174A3A]" />
                      <span>{event.date}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <MapPin className="w-3.5 h-3.5 shrink-0 text-[#174A3A]" />
                      <span>{event.location}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Users className="w-3.5 h-3.5 shrink-0 text-[#174A3A]" />
                      <span>{event.spotsLeft} places remaining</span>
                    </div>
                  </div>
                  <div className="mt-auto pt-2">
                    <TenantCtaButton
                      as="link"
                      to={event.href || createPageUrl("Events")}
                      className="w-full"
                      fallbackVariant="default"
                      data-testid={`button-event-register-${event.id}`}
                    >
                      Register
                    </TenantCtaButton>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>

        {/* ── Resources ─────────────────────────────────── */}
        <section data-testid="section-resources">
          <SectionHeader
            icon={Layers}
            title="Member Resources"
            linkLabel="All Resources"
            linkTo={createPageUrl("Resources")}
            testPrefix="resources"
          />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {SAMPLE_RESOURCES.map((res) => (
              <Card
                key={res.id}
                className="flex flex-col hover-elevate border-[#8FAE98]/30 bg-white/95"
                data-testid={`card-resource-${res.id}`}
              >
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1">
                      <Badge
                        variant="secondary"
                        className="text-xs mb-2 bg-[#174A3A]/10 text-[#174A3A] no-default-hover-elevate no-default-active-elevate"
                        data-testid={`badge-resource-category-${res.id}`}
                      >
                        {res.category}
                      </Badge>
                      <CardTitle className="text-base leading-snug line-clamp-2 text-[#29332F]">
                        {res.title}
                      </CardTitle>
                    </div>
                    <div className="shrink-0 mt-1 text-[#174A3A]/70">
                      <ResourceIcon type={res.type} />
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="flex flex-col flex-1 pt-0 gap-4">
                  <p className="text-sm text-muted-foreground line-clamp-3">
                    {res.description}
                  </p>
                  <div className="mt-auto flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">{res.date}</span>
                    <TenantCtaButton
                      as="link"
                      to={createPageUrl("Resources")}
                      size="sm"
                      fallbackVariant="outline"
                      data-testid={`button-resource-access-${res.id}`}
                    >
                      <ResourceLabel type={res.type} />
                      <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
                    </TenantCtaButton>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>

        {/* ── Articles ──────────────────────────────────── */}
        <section data-testid="section-articles">
          <SectionHeader
            icon={BookOpen}
            title="Latest Articles"
            linkLabel="All Articles"
            linkTo={createPageUrl("Articles")}
            testPrefix="articles"
          />
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {SAMPLE_ARTICLES.map((article) => (
              <Card
                key={article.id}
                className="overflow-hidden flex flex-col hover-elevate border-[#8FAE98]/30 bg-white/95"
                data-testid={`card-article-${article.id}`}
              >
                {article.image && (
                  <div className="h-40 overflow-hidden bg-muted">
                    <img
                      src={article.image}
                      alt={article.title}
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}
                <CardContent className="flex flex-col flex-1 pt-4 pb-5 gap-3">
                  <Badge
                    variant="secondary"
                    className="self-start text-xs bg-[#174A3A]/10 text-[#174A3A] no-default-hover-elevate no-default-active-elevate"
                    data-testid={`badge-article-category-${article.id}`}
                  >
                    {article.category}
                  </Badge>
                  <h3 className="font-semibold text-base leading-snug line-clamp-2 text-[#29332F]">
                    {article.title}
                  </h3>
                  <p className="text-sm text-muted-foreground line-clamp-3">
                    {article.summary}
                  </p>
                  <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                    <span className="text-xs text-muted-foreground">
                      {article.author} · {article.date}
                    </span>
                    <TenantCtaButton
                      as="link"
                      to={createPageUrl("Articles")}
                      size="sm"
                      fallbackVariant="ghost"
                      data-testid={`button-article-read-${article.id}`}
                    >
                      Read
                      <ArrowRight className="w-3.5 h-3.5 ml-1" />
                    </TenantCtaButton>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>

        {/* ── Forum ─────────────────────────────────────── */}
        <section data-testid="section-forum">
          <SectionHeader
            icon={MessageSquare}
            title="Community Forum"
            linkLabel="Go to Forum"
            linkTo={createPageUrl("Forum")}
            testPrefix="forum"
          />
          <Card className="border-[#8FAE98]/30 bg-white/95">
            <div className="divide-y divide-[#8FAE98]/20">
              {SAMPLE_THREADS.map((thread) => {
                const colour = avatarColour(thread.author);
                return (
                  <div
                    key={thread.id}
                    className="flex items-start gap-4 px-5 py-4 cursor-pointer hover-elevate"
                    onClick={() => navigate(createPageUrl("Forum"))}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => e.key === "Enter" && navigate(createPageUrl("Forum"))}
                    data-testid={`row-thread-${thread.id}`}
                  >
                    <Avatar className={`h-9 w-9 shrink-0 mt-0.5 ${colour.bg}`}>
                      <AvatarFallback className={`text-xs font-medium ${colour.bg} ${colour.text}`}>
                        {initials(thread.author)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        {thread.pinned && (
                          <Badge
                            variant="outline"
                            className="text-xs bg-[#D5A642]/15 text-[#8A6619] border-[#D5A642]/40 no-default-hover-elevate no-default-active-elevate"
                            data-testid={`badge-thread-pinned-${thread.id}`}
                          >
                            <Pin className="w-3 h-3 mr-0.5" />
                            Pinned
                          </Badge>
                        )}
                        <span
                          className="font-medium text-sm leading-snug text-[#29332F]"
                          data-testid={`text-thread-title-${thread.id}`}
                        >
                          {thread.title}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        by {thread.author} · {thread.lastActivity}
                      </p>
                    </div>
                    <div className="hidden sm:flex items-center gap-4 shrink-0 text-muted-foreground text-sm">
                      <div className="flex items-center gap-1" data-testid={`text-thread-replies-${thread.id}`}>
                        <MessageCircle className="w-3.5 h-3.5 text-[#174A3A]" />
                        {thread.replies}
                      </div>
                      <div className="flex items-center gap-1" data-testid={`text-thread-views-${thread.id}`}>
                        <Eye className="w-3.5 h-3.5 text-[#8FAE98]" />
                        {thread.views}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="px-5 py-3 border-t border-[#8FAE98]/20 bg-[#F5F6F2]/70 flex justify-end">
              <Button
                variant="ghost"
                size="sm"
                className="text-[#174A3A] hover:bg-[#174A3A]/10"
                asChild
                data-testid="button-forum-view-all"
              >
                <Link to={createPageUrl("Forum")}>
                  View all discussions
                  <ChevronRight className="w-4 h-4 ml-1" />
                </Link>
              </Button>
            </div>
          </Card>
        </section>
      </div>

      {/* ── Footer CTA ────────────────────────────────── */}
      <section
        className="border-t border-[#8FAE98]/30 bg-white/80 backdrop-blur-sm mt-8"
        data-testid="section-footer-cta"
      >
        <div className="max-w-6xl mx-auto px-6 py-10 flex flex-col sm:flex-row items-center justify-between gap-6">
          <div>
            <h3 className="font-semibold text-lg text-[#29332F]">Ready to dive in?</h3>
            <p className="text-muted-foreground text-sm mt-1">
              Update your member profile, log your CPD, and personalise your
              AESP preferences.
            </p>
          </div>
          <div className="flex flex-wrap gap-3 shrink-0">
            <Button
              variant="outline"
              className="border-[#174A3A]/40 text-[#174A3A] hover:bg-[#174A3A]/10"
              asChild
              data-testid="button-footer-preferences"
            >
              <Link to={createPageUrl("Preferences")}>My Profile</Link>
            </Button>
            <TenantCtaButton
              as="link"
              to={createPageUrl("Events")}
              fallbackVariant="default"
              data-testid="button-footer-events"
            >
              Browse Events
              <ArrowRight className="w-4 h-4 ml-2" />
            </TenantCtaButton>
          </div>
        </div>
      </section>
    </div>
  );
}

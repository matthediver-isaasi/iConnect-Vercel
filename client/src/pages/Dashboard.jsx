
import React from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Calendar, CreditCard, Ticket, Wallet, ArrowRight, CheckCircle2, Inbox, Mail } from "lucide-react";
import { createPageUrl } from "@/utils";
import { Link } from "react-router-dom";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { useInboxUnreadCount } from "@/hooks/useInbox";
import { useTenantBranding } from "@/contexts/TenantBrandingContext";
import DashboardWidgetBuilder from "@/components/dashboard/DashboardWidgetBuilder";

export default function DashboardPage() {
  const { memberInfo, organizationInfo, isFeatureExcluded } = useMemberAccess();
  const inboxEnabled = !isFeatureExcluded("communication.inbox");
  const inboxUnreadCount = useInboxUnreadCount({ enabled: inboxEnabled });
  const { branding } = useTenantBranding();
  const tenantName = branding?.name;
  const isAesp = branding?.slug === "aesp";

  if (!memberInfo || !organizationInfo) {
    return (
      <div className="min-h-screen p-4 md:p-8 flex items-center justify-center">
        <div className="animate-pulse text-slate-600">Loading...</div>
      </div>
    );
  }

  const totalProgramTickets = organizationInfo.program_ticket_balances 
    ? Object.values(organizationInfo.program_ticket_balances).reduce((sum, val) => sum + val, 0)
    : 0;

  const features = [
    {
      icon: Calendar,
      title: "Browse Events",
      description: tenantName 
        ? `Explore our comprehensive calendar of professional development events, training sessions, and networking opportunities tailored for ${tenantName} members.`
        : 'Explore our comprehensive calendar of professional development events, training sessions, and networking opportunities.',
      link: createPageUrl('Events'),
      linkText: "View Events",
      color: "blue"
    },
    {
      icon: CreditCard,
      title: "My Bookings",
      description: "View and manage all your event registrations in one place. Track your upcoming events and download booking confirmations.",
      link: createPageUrl('MyBookings'),
      linkText: "View Bookings",
      color: "green"
    },
    {
      icon: Ticket,
      title: "Program Tickets",
      description: "Purchase and manage program-specific tickets that give you flexible access to events within designated training programs.",
      link: createPageUrl('BuyProgramTickets'),
      linkText: "Buy Tickets",
      color: "purple"
    },
    {
      icon: Wallet,
      title: "Account Balances",
      description: "Monitor your organisation's training fund balance and available vouchers. Keep track of your professional development budget.",
      link: createPageUrl('Balances'),
      linkText: "View Balances",
      color: "indigo"
    }
  ];

  const steps = [
    "Browse available events and filter by program",
    "Check your organisation's available tickets and vouchers",
    "Register yourself or colleagues for events",
    "Manage your bookings and track attendance"
  ];

  const colorClasses = isAesp
    ? {
        blue: { bg: "from-[#174A3A] to-[#0F3328]", icon: "bg-[#E8EFE9] text-[#174A3A]", border: "border-[#CFE0D4]" },
        green: { bg: "from-[#24634F] to-[#174A3A]", icon: "bg-[#E8EFE9] text-[#24634F]", border: "border-[#CFE0D4]" },
        purple: { bg: "from-[#B38223] to-[#8F6518]", icon: "bg-[#FBF3E0] text-[#9A6E1C]", border: "border-[#EAD9AE]" },
        indigo: { bg: "from-[#1E5946] to-[#11382C]", icon: "bg-[#E8EFE9] text-[#11382C]", border: "border-[#CFE0D4]" }
      }
    : {
        blue: { bg: "from-blue-600 to-indigo-600", icon: "bg-blue-100 text-blue-600", border: "border-blue-200" },
        green: { bg: "from-green-600 to-emerald-600", icon: "bg-green-100 text-green-600", border: "border-green-200" },
        purple: { bg: "from-purple-600 to-pink-600", icon: "bg-purple-100 text-purple-600", border: "border-purple-200" },
        indigo: { bg: "from-indigo-600 to-blue-600", icon: "bg-indigo-100 text-indigo-600", border: "border-indigo-200" }
      };

  return (
    <div className="min-h-screen">
      {/* Dynamic widget builder (renders nothing for users with no widgets and no manage permissions) */}
      <DashboardWidgetBuilder />

      {/* Hero Section */}
      <div
        className={
          isAesp
            ? "text-white py-16 px-4 md:px-8"
            : "bg-gradient-to-r from-blue-600 to-indigo-600 text-white py-16 px-4 md:px-8"
        }
        style={isAesp ? { background: "linear-gradient(135deg, #174A3A 0%, #0F3328 100%)" } : undefined}
      >
        <div className="max-w-7xl mx-auto">
          <div className="max-w-3xl" data-tour="dashboard-welcome">
            <h1 className="text-4xl md:text-5xl font-bold mb-4">
              Welcome back, {memberInfo.first_name}!
            </h1>
            <p className={`text-xl mb-8 ${isAesp ? "text-[#D5E3D9]" : "text-blue-100"}`}>
              Your professional development journey starts here. Book training events, manage your tickets, and stay connected with {tenantName ? `the ${tenantName} community` : 'our community'}.
            </p>
            <div className="flex flex-wrap gap-4">
              <Link to={createPageUrl('Events')}>
                <Button
                  size="lg"
                  className={
                    isAesp
                      ? "bg-white text-[#174A3A] hover:bg-[#F5F6F2] font-semibold"
                      : "bg-white text-blue-600 hover:bg-blue-50"
                  }
                >
                  Browse Events
                  <ArrowRight className="w-5 h-5 ml-2" />
                </Button>
              </Link>
              <Link to={createPageUrl('MyBookings')}>
                <Button
                  size="lg"
                  className={
                    isAesp
                      ? "bg-[#D5A642] text-[#11382C] hover:bg-[#C69632] font-semibold"
                      : "bg-white text-blue-600 hover:bg-blue-50"
                  }
                >
                  My Bookings
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </div>

      {/* Quick Stats */}
      <div className="max-w-7xl mx-auto px-4 md:px-8 -mt-8 mb-12">
        <div className="grid md:grid-cols-3 gap-6">
          <Card className={`${isAesp ? "border-[#CFE0D4]" : "border-slate-200"} shadow-lg`}>
            <CardContent className="p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-slate-600 mb-1">Organisation</p>
                  <p className={`text-xl font-bold ${isAesp ? "text-[#11382C]" : "text-slate-900"}`}>{organizationInfo.name}</p>
                </div>
                <div className={`p-3 rounded-lg ${isAesp ? "bg-[#E8EFE9]" : "bg-blue-100"}`}>
                  <Calendar className={`w-6 h-6 ${isAesp ? "text-[#174A3A]" : "text-blue-600"}`} />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className={`${isAesp ? "border-[#CFE0D4]" : "border-slate-200"} shadow-lg`}>
            <CardContent className="p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-slate-600 mb-1">Training Fund</p>
                  <p className={`text-xl font-bold ${isAesp ? "text-[#24634F]" : "text-green-600"}`}>£{(organizationInfo.training_fund_balance || 0).toFixed(2)}</p>
                </div>
                <div className={`p-3 rounded-lg ${isAesp ? "bg-[#E8EFE9]" : "bg-green-100"}`}>
                  <Wallet className={`w-6 h-6 ${isAesp ? "text-[#24634F]" : "text-green-600"}`} />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className={`${isAesp ? "border-[#EAD9AE]" : "border-slate-200"} shadow-lg`}>
            <CardContent className="p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-slate-600 mb-1">Program Tickets</p>
                  <p className={`text-xl font-bold ${isAesp ? "text-[#9A6E1C]" : "text-purple-600"}`}>{totalProgramTickets}</p>
                </div>
                <div className={`p-3 rounded-lg ${isAesp ? "bg-[#FBF3E0]" : "bg-purple-100"}`}>
                  <Ticket className={`w-6 h-6 ${isAesp ? "text-[#9A6E1C]" : "text-purple-600"}`} />
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* New messages indicator */}
      {inboxEnabled && inboxUnreadCount > 0 && (
        <div className="max-w-7xl mx-auto px-4 md:px-8 -mt-4 mb-12">
          <Link to={createPageUrl("Inbox")} data-testid="link-inbox-indicator">
            <Card className={`${isAesp ? "border-[#CFE0D4]" : "border-slate-200"} shadow-sm hover-elevate active-elevate-2`}>
              <CardContent className="p-4 flex items-center gap-4">
                <div className={`p-3 rounded-lg ${isAesp ? "bg-[#E8EFE9]" : "bg-blue-100"}`}>
                  <Mail className={`w-5 h-5 ${isAesp ? "text-[#174A3A]" : "text-blue-600"}`} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-slate-900" data-testid="text-inbox-indicator">
                    You have {inboxUnreadCount} new {inboxUnreadCount === 1 ? "message" : "messages"}
                  </p>
                  <p className="text-sm text-slate-600">Open your inbox to read them.</p>
                </div>
                <ArrowRight className="w-5 h-5 text-slate-400 shrink-0" />
              </CardContent>
            </Card>
          </Link>
        </div>
      )}

      {/* How It Works */}
      <div className="max-w-7xl mx-auto px-4 md:px-8 mb-12">
        <Card className={`${isAesp ? "border-[#CFE0D4]" : "border-slate-200"} shadow-sm`}>
          <CardHeader className={`border-b ${isAesp ? "border-[#CFE0D4]" : "border-slate-200"}`}>
            <CardTitle className={`text-2xl ${isAesp ? "text-[#11382C]" : ""}`}>How to Use This Portal</CardTitle>
            <CardDescription className="text-base mt-2">
              Follow these simple steps to make the most of your {tenantName ? `${tenantName} membership` : 'membership'}
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-4">
              {steps.map((step, index) => (
                <div key={index} className="flex items-start gap-3">
                  <div className={`flex-shrink-0 w-8 h-8 ${isAesp ? "bg-[#174A3A]" : "bg-blue-600"} text-white rounded-full flex items-center justify-center font-bold`}>
                    {index + 1}
                  </div>
                  <p className="text-slate-700 pt-1">{step}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Features Grid */}
      <div className="max-w-7xl mx-auto px-4 md:px-8 pb-12">
        <h2 className={`text-3xl font-bold mb-8 ${isAesp ? "text-[#11382C]" : "text-slate-900"}`}>Portal Features</h2>
        <div className="grid md:grid-cols-2 gap-6" data-tour="dashboard-features">
          {features.map((feature, index) => {
            const Icon = feature.icon;
            const colors = colorClasses[feature.color];
            
            return (
              <Card key={index} className={`border-2 ${colors.border} hover:shadow-xl transition-all`}>
                <CardHeader>
                  <div className="flex items-start justify-between mb-4">
                    <div className={`p-3 ${colors.icon} rounded-lg`}>
                      <Icon className="w-6 h-6" />
                    </div>
                  </div>
                  <CardTitle className={`text-xl mb-2 ${isAesp ? "text-[#11382C]" : ""}`}>{feature.title}</CardTitle>
                  <CardDescription className="text-base text-slate-600">
                    {feature.description}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Link to={feature.link}>
                    <Button className={`w-full bg-gradient-to-r ${colors.bg} hover:opacity-90 text-white`}>
                      {feature.linkText}
                      <ArrowRight className="w-4 h-4 ml-2" />
                    </Button>
                  </Link>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      {/* Support Section */}
      <div className="max-w-7xl mx-auto px-4 md:px-8 pb-16">
        <Card className={`shadow-sm ${isAesp ? "border-[#CFE0D4] bg-gradient-to-r from-[#F5F6F2] to-[#E8EFE9]" : "border-slate-200 bg-gradient-to-r from-slate-50 to-blue-50"}`}>
          <CardContent className="p-8 text-center">
            <h3 className={`text-2xl font-bold mb-3 ${isAesp ? "text-[#11382C]" : "text-slate-900"}`}>Need Help?</h3>
            <p className="text-slate-600 mb-6 max-w-2xl mx-auto">
              If you have any questions about using the portal, booking events, or managing your account, 
              please don't hesitate to contact your {tenantName ? `${tenantName} membership` : 'membership'} administrator.
            </p>
            <div className="flex flex-wrap justify-center gap-4">
              <CheckCircle2 className="w-5 h-5 text-green-600" />
              <span className="text-sm text-slate-600">Easy event booking</span>
              <CheckCircle2 className="w-5 h-5 text-green-600" />
              <span className="text-sm text-slate-600">Flexible ticket management</span>
              <CheckCircle2 className="w-5 h-5 text-green-600" />
              <span className="text-sm text-slate-600">Real-time balance tracking</span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
